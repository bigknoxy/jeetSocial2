// Regression tests for #21: the fallback keyword filter used substring matching,
// so ordinary sentences containing "hit", "die", "bad" or "hate" were rejected,
// and it logged the full post text to stdout.
//
// The AI service is pointed at a dead port so every request exercises the
// keyword fallback, which is what this issue is about.

process.env.AI_MODERATION_URL = "http://127.0.0.1:1/predict";

const server = (await import("./index")).default;

async function moderate(text: string): Promise<any> {
  const res = await server.fetch(
    new Request("http://localhost/moderate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text }),
    })
  );
  expect(res.status).toBe(200);
  return res.json();
}

describe("fallback keyword filter", () => {
  test("allows 'hit' inside an idiom", async () => {
    const result = await moderate("you hit the nail on the head");
    expect(result.allowed).toBe(true);
    expect(result.method).toBe("Fallback");
  });

  test("allows 'die' inside an idiom", async () => {
    const result = await moderate("don't die of laughter");
    expect(result.allowed).toBe(true);
    expect(result.method).toBe("Fallback");
  });

  test("allows 'bad' in a neutral phrase", async () => {
    const result = await moderate("that's a bad idea for a first attempt");
    expect(result.allowed).toBe(true);
    expect(result.method).toBe("Fallback");
  });

  test("allows 'hate' about something, not a person", async () => {
    const result = await moderate("I hate that rain");
    expect(result.allowed).toBe(true);
    expect(result.method).toBe("Fallback");
  });

  test("still rejects direct insults", async () => {
    for (const text of ["you bitch", "you asshole", "you stupid idiot", "you moron"]) {
      const result = await moderate(text);
      expect(result.allowed).toBe(false);
    }
  });

  test("still rejects threats and slurs", async () => {
    for (const text of ["I will kill you", "you racist", "you sexist", "this is disgusting"]) {
      const result = await moderate(text);
      expect(result.allowed).toBe(false);
    }
  });

  test("does not log the post text", async () => {
    const secret = "secret-post-text-xyz";
    const logs: string[] = [];
    const original = console.log;
    console.log = (...args: unknown[]) => {
      logs.push(args.map(String).join(" "));
    };
    try {
      await moderate(secret);
    } finally {
      console.log = original;
    }
    expect(logs.some((line) => line.includes(secret))).toBe(false);
  });
});