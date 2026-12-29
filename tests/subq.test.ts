import { describe, expect, it, vi } from "vitest";
import { createSubqProvider, SNAP_MODEL } from "../src/providers/subq.ts";
import { DecisionError, type DecisionRequest } from "../src/providers/types.ts";

const request: DecisionRequest = {
  state: { title: "x" },
  questions: {
    needs_review: { type: "noul", instructions: "Needs review?" },
    size: { type: "score", instructions: "Size?", criteria: ["small", "large"] },
  },
};

const okBody = {
  model: SNAP_MODEL,
  answers: {
    needs_review: { type: "noul", noul: 0.7 },
    size: { type: "score", score: 0.2, legend: { "0": "small", "1": "large" }, probabilities: { "0": 0.8, "1": 0.2 }, confidence: 0.6 },
  },
  usage: { input_tokens: 42, output_tokens: 0 },
};

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const noSleep = async () => {};

describe("SubQ provider", () => {
  it("sends the pinned model with a bearer key and returns typed answers", async () => {
    const fetchMock = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => json(200, okBody));
    const provider = createSubqProvider({ apiKey: "k", fetch: fetchMock as typeof fetch });
    const result = await provider.decide(request);
    expect(result).toMatchObject({ model: SNAP_MODEL, inputTokens: 42 });
    expect(result.answers.needs_review).toEqual({ type: "noul", noul: 0.7 });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://api.subq.ai/v1/systemone");
    expect((init!.headers as Record<string, string>).authorization).toBe("Bearer k");
    expect(JSON.parse(init!.body as string)).toMatchObject({ model: SNAP_MODEL, questions: request.questions });
  });

  it("retries rate limits and overload, then succeeds", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(429, { detail: { error_type: "rate_limit_error", message: "slow down" } }))
      .mockResolvedValueOnce(json(529, { detail: { error_type: "overloaded_error", message: "busy" } }))
      .mockResolvedValueOnce(json(200, okBody));
    const provider = createSubqProvider({ apiKey: "k", fetch: fetchMock, sleep: noSleep });
    await expect(provider.decide(request)).resolves.toMatchObject({ inputTokens: 42 });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("tells the caller before every attempt, and sends nothing more once the caller refuses", async () => {
    const fetchMock = vi.fn().mockResolvedValue(json(503, { detail: { error_type: "unavailable", message: "down" } }));
    const attempts: number[] = [];
    const refused = new DecisionError("cap reached", { status: null, errorType: "request_cap", retryable: false });
    const provider = createSubqProvider({
      apiKey: "k",
      fetch: fetchMock,
      sleep: noSleep,
      beforeAttempt: (attempt) => {
        attempts.push(attempt);
        if (attempt === 2) throw refused;
      },
    });
    await expect(provider.decide(request)).rejects.toBe(refused);
    expect(attempts).toEqual([0, 1, 2]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not retry a validation error", async () => {
    const fetchMock = vi.fn().mockResolvedValue(json(422, { detail: { error_type: "validation_error", message: "bad" } }));
    const provider = createSubqProvider({ apiKey: "k", fetch: fetchMock, sleep: noSleep });
    const error = await provider.decide(request).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DecisionError);
    expect(error).toMatchObject({ status: 422, errorType: "validation_error", retryable: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("rejects an answer of the wrong type", async () => {
    const bad = { ...okBody, answers: { ...okBody.answers, needs_review: { type: "choice", choice: "a" } } };
    const provider = createSubqProvider({ apiKey: "k", fetch: vi.fn().mockResolvedValue(json(200, bad)), sleep: noSleep });
    await expect(provider.decide(request)).rejects.toMatchObject({ errorType: "invalid_answer" });
  });

  it("refuses to start without a key", () => {
    expect(() => createSubqProvider({ apiKey: "" })).toThrow(/SUBQ_API_KEY/);
  });
});
