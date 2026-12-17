import { createHash } from "node:crypto";
import { Hono } from 'hono';
import { logger } from 'hono/logger';

const app = new Hono();

app.use('*', logger());

const AI_MODERATION_URL = process.env.AI_MODERATION_URL || 'http://moderation-python:8000/predict';
// 'bad', 'hit', 'die' and 'hate' were removed: as substrings they reject
// ordinary sentences ("you hit the nail on the head", "don't die of laughter",
// "that's a bad idea", "I hate that rain"). The AI service is the primary
// filter; this list is only the degraded fallback when it is unavailable.
const BANNED_KEYWORDS = [
  'f***', 's***', 'bitch', 'asshole', 'kill', 'stupid', 'idiot', 'moron',
  'dumb', 'ugly', 'worst', 'horrible', 'disgusting', 'terrible', 'awful',
  'violent', 'attack', 'punch', 'kick', 'racist', 'sexist', 'homophobic',
  'trash'
];

const escapeRegExp = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Whole words only: "hit" must not fire inside an idiom, and the censored
// forms ("f***") are matched literally because they have no word boundary.
const BANNED_WORD_PATTERN = new RegExp(
  `\\b(${BANNED_KEYWORDS.filter((word) => /^\w+$/.test(word))
    .map(escapeRegExp)
    .join("|")})\\b`,
  "i"
);

const BANNED_LITERAL_PATTERNS = BANNED_KEYWORDS.filter((word) => !/^\w+$/.test(word)).map(
  (word) => new RegExp(escapeRegExp(word), "i")
);

function containsBannedKeyword(text: string): boolean {
  if (BANNED_WORD_PATTERN.test(text)) return true;
  return BANNED_LITERAL_PATTERNS.some((pattern) => pattern.test(text));
}

interface AIModerationResponse {
  toxic?: number;
  severe_toxic?: number;
  obscene?: number;
  threat?: number;
  insult?: number;
  identity_hate?: number;
  [key: string]: number | undefined;
}

// Simple in-memory metrics
const metrics = {
  totalRequests: 0,
  aiSuccess: 0,
  aiRejected: 0,
  fallbackUsed: 0,
  fallbackRejected: 0,
};

async function callAIModeration(text: string): Promise<{ allowed: boolean; reason?: string; method: 'AI' | 'Fallback' }> {
  try {
    const url = new URL(AI_MODERATION_URL);
    url.searchParams.append('text', text);

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8000);

    const response = await fetch(url.toString(), {
      method: 'GET',
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    if (!response.ok) throw new Error(`AI service returned ${response.status}`);

    const resultText = (await response.text()).trim();
    metrics.aiSuccess++;

    if (resultText === '1') {
      metrics.aiRejected++;
      return {
        allowed: false,
        reason: "This message doesn't quite match our kindness guidelines. Could you try rephrasing it to be a bit more positive?",
        method: 'AI'
      };
    }

    return { allowed: true, method: 'AI' };
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    console.error(`[Moderation] AI service failure (${AI_MODERATION_URL}):`, errorMessage);
    metrics.fallbackUsed++;

    if (containsBannedKeyword(text)) {
      metrics.fallbackRejected++;
      return {
        allowed: false,
        reason: "We're all about good vibes here! Please avoid using unkind language so we can keep the community supportive.",
        method: 'Fallback'
      };
    }

    return { allowed: true, method: 'Fallback' };
  }
}

app.get('/metrics', (c) => c.json(metrics));

app.post('/moderate', async (c) => {
  const { text } = await c.req.json<{ text: string }>();
  metrics.totalRequests++;

  if (!text) {
    return c.json({ allowed: true });
  }

  const result = await callAIModeration(text);

  // Structured logging for decisions. The post text is not logged: only a
  // fingerprint and length, so incident review can correlate a decision
  // without retaining user content.
  console.log(JSON.stringify({
    timestamp: new Date().toISOString(),
    textSha256_12: createHash("sha256").update(text).digest("hex").slice(0, 12),
    textLength: text.length,
    ...result
  }));

  return c.json(result);
});

export default {
  port: 3001,
  fetch: app.fetch,
};