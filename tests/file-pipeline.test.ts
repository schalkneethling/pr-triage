import { describe, expect, it, vi } from "vitest";
import { parseUnifiedDiff } from "../src/diff.ts";
import { averagedFileScores, decideFiles, fileScores, RequestBudget, type StoredFileDecision } from "../src/file-pipeline.ts";
import { createSubqProvider } from "../src/providers/subq.ts";
import { DecisionError, type Answer, type DecisionProvider, type DecisionRequest } from "../src/providers/types.ts";
import { createLimiter } from "../src/retry.ts";

const fileDiff = (path: string, lines: number) =>
  `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1,${lines} @@\n${"+x\n".repeat(lines)}`;

/** Answers 0.9 to every "comment" question and 0.2 to every "judgement" question, and records what it was sent. */
function fakeProvider(fail?: (request: DecisionRequest, call: number) => Error | null) {
  const seen: DecisionRequest[] = [];
  const provider: DecisionProvider = {
    id: "fake",
    model: "fake-1",
    capabilities: { maxQuestions: 256, maxStateTokens: 393_216 },
    decide: async (request) => {
      seen.push(request);
      const error = fail?.(request, seen.length);
      if (error) throw error;
      const answers: Record<string, Answer> = {};
      for (const name of Object.keys(request.questions)) answers[name] = { type: "noul", noul: name.endsWith("_comment") ? 0.9 : 0.2 };
      return { model: "fake-1", answers, inputTokens: 100 };
    },
  };
  return { provider, seen };
}

const files = parseUnifiedDiff([fileDiff("lib/a.js", 3), fileDiff("package-lock.json", 50), fileDiff("docs/a.md", 1)].join(""));
const pr = { number: 7, repository: "eslint/eslint", title: "fix: something", body: "Why.", files };
const run = createLimiter(2);

describe("decideFiles", () => {
  it("stores both answers for each file asked about, and null for the rest", async () => {
    const { provider, seen } = fakeProvider();
    const stored = await decideFiles(provider, pr, "whole-pr", new RequestBudget(10), run);
    expect(seen).toHaveLength(1);
    expect(stored).toMatchObject({ number: 7, model: "fake-1", variant: "whole-pr", requests: 1, inputTokens: 100, notAsked: [1], cut: [] });
    expect(stored!.files).toEqual([
      { path: "lib/a.js", comment: 0.9, judgement: 0.2 },
      { path: "package-lock.json", comment: null, judgement: null },
      { path: "docs/a.md", comment: 0.9, judgement: 0.2 },
    ]);
  });

  it("sends one request per file in the one-file variant", async () => {
    const { provider, seen } = fakeProvider();
    const budget = new RequestBudget(10);
    const stored = await decideFiles(provider, pr, "one-file", budget, run);
    expect(seen).toHaveLength(2);
    expect(stored).toMatchObject({ requests: 2, inputTokens: 200 });
    expect(budget.left).toBe(8);
  });

  it("sends nothing when the budget cannot cover the whole PR", async () => {
    const { provider, seen } = fakeProvider();
    const budget = new RequestBudget(1);
    expect(await decideFiles(provider, pr, "one-file", budget, run)).toBeNull();
    expect(seen).toHaveLength(0);
    expect(budget.left).toBe(1);
  });

  it("halves the character budget and asks again after a 400", async () => {
    const tooLarge = new DecisionError("too large", { status: 400, errorType: "invalid_request", retryable: false });
    const { provider, seen } = fakeProvider((_request, call) => (call === 1 ? tooLarge : null));
    const budget = new RequestBudget(10);
    const stored = await decideFiles(provider, pr, "whole-pr", budget, run);
    expect(seen).toHaveLength(2);
    expect(stored!.files[0]).toEqual({ path: "lib/a.js", comment: 0.9, judgement: 0.2 });
    // Both attempts count against the budget, because both were sent.
    expect(budget.left).toBe(8);
    expect(stored!.requests).toBe(1);
  });

  it("passes on an error that is not about size", async () => {
    const outOfCredits = new DecisionError("no credits", { status: 402, errorType: "insufficient_credits", retryable: false });
    const { provider } = fakeProvider(() => outOfCredits);
    await expect(decideFiles(provider, pr, "whole-pr", new RequestBudget(10), run)).rejects.toBe(outOfCredits);
  });
});

describe("RequestBudget", () => {
  it("charges each attempt after a request's first, which decideFiles has already set aside", () => {
    const budget = new RequestBudget(2);
    expect(budget.take(1)).toBe(true);
    budget.chargeAttempt(0);
    expect(budget.left).toBe(1);
    budget.chargeAttempt(1);
    expect(budget.left).toBe(0);
  });

  it("refuses a further attempt once nothing is left, with an error that is not retried", () => {
    const budget = new RequestBudget(1);
    budget.take(1);
    const error = (() => {
      try {
        budget.chargeAttempt(1);
        return null;
      } catch (thrown) {
        return thrown;
      }
    })();
    expect(error).toBeInstanceOf(DecisionError);
    expect(error).toMatchObject({ errorType: "request_cap", retryable: false });
  });

  it("stops the SubQ provider from sending a request again once the cap is reached", async () => {
    const budget = new RequestBudget(1);
    const unavailable = () => new Response(JSON.stringify({ detail: { error_type: "unavailable", message: "down" } }), { status: 503 });
    const fetchMock = vi.fn(async () => unavailable());
    const provider = createSubqProvider({ apiKey: "k", fetch: fetchMock, sleep: async () => {}, beforeAttempt: budget.chargeAttempt });
    await expect(decideFiles(provider, pr, "whole-pr", budget, run)).rejects.toMatchObject({ errorType: "request_cap" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(budget.left).toBe(0);
  });
});

describe("fileScores", () => {
  it("gives a file no question was asked about a score of zero", () => {
    const stored = {
      files: [
        { path: "lib/a.js", comment: 0.9, judgement: 0.2 },
        { path: "package-lock.json", comment: null, judgement: null },
      ],
    } as StoredFileDecision;
    expect(fileScores(stored, "comment")).toEqual([0.9, 0]);
    expect(fileScores(stored, "judgement")).toEqual([0.2, 0]);
  });
});

describe("averagedFileScores", () => {
  it("averages a file's two answers, and gives a file no question was asked about zero", () => {
    const stored = {
      files: [
        { path: "lib/a.js", comment: 0.9, judgement: 0.2 },
        { path: "package-lock.json", comment: null, judgement: null },
      ],
    } as StoredFileDecision;
    expect(averagedFileScores(stored)).toEqual([0.55, 0]);
  });
});

describe("createLimiter", () => {
  it("never runs more than the limit at once", async () => {
    const limit = createLimiter(2);
    let running = 0;
    let most = 0;
    await Promise.all(
      Array.from({ length: 6 }, () =>
        limit(async () => {
          most = Math.max(most, ++running);
          await new Promise((resolve) => setTimeout(resolve, 1));
          running--;
        }),
      ),
    );
    expect(most).toBe(2);
  });
});
