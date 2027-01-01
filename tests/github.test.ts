import { afterEach, describe, expect, it, vi } from "vitest";
import { GitHubClient, HttpError } from "../src/github.ts";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

describe("GitHubClient retries", () => {
  // The backoff delay is a random share of a second; zero keeps the tests instant.
  const noDelay = () => vi.spyOn(Math, "random").mockReturnValue(0);
  afterEach(() => vi.restoreAllMocks());

  it("sends a GraphQL query again after a server error", async () => {
    noDelay();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(502, { message: "Bad Gateway" }))
      .mockResolvedValueOnce(json(200, { data: { ok: true } }));
    const client = new GitHubClient("t", { fetch: fetchMock });

    await expect(client.graphql("query { viewer { login } }", {})).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("waits for the reset when the GraphQL budget is used up, then runs the query again", async () => {
    const resetInSeconds = Math.floor(Date.now() / 1000) + 120;
    const limited = new Response(JSON.stringify({ errors: [{ type: "RATE_LIMIT", message: "API rate limit already exceeded" }] }), {
      status: 200,
      headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(resetInSeconds) },
    });
    const fetchMock = vi.fn().mockResolvedValueOnce(limited).mockResolvedValueOnce(json(200, { data: { ok: true } }));
    const sleep = vi.fn(async (_ms: number) => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    const client = new GitHubClient("t", { fetch: fetchMock, sleep });

    await expect(client.graphql("query { viewer { login } }", {})).resolves.toEqual({ ok: true });
    expect(sleep).toHaveBeenCalledTimes(1);
    const waited = sleep.mock.calls[0]![0];
    expect(waited).toBeGreaterThan(110_000);
    expect(waited).toBeLessThanOrEqual(121_000);
  });

  it("reports a GraphQL error that is not a rate limit at once", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(json(200, { errors: [{ message: "Field 'nope' doesn't exist" }] }));
    const sleep = vi.fn(async () => {});
    const client = new GitHubClient("t", { fetch: fetchMock, sleep });

    await expect(client.graphql("query { nope }", {})).rejects.toThrow(/GraphQL: Field 'nope'/);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("refuses a GraphQL mutation, which must not be sent twice", async () => {
    const fetchMock = vi.fn();
    const client = new GitHubClient("t", { fetch: fetchMock });

    await expect(client.graphql("mutation { addStar(input: {}) { clientMutationId } }", {})).rejects.toThrow(/only runs queries/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not send a REST POST again after a server error", async () => {
    noDelay();
    const fetchMock = vi.fn().mockResolvedValueOnce(json(502, { message: "Bad Gateway" }));
    const client = new GitHubClient("t", { fetch: fetchMock });

    await expect(client.sendJson("POST", "/repos/o/r/issues/1/comments", { body: "hi" })).rejects.toBeInstanceOf(HttpError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
