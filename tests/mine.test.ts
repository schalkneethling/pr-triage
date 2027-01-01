import { describe, expect, it, vi } from "vitest";
import { GitHubClient } from "../src/github.ts";
import { minePrs } from "../src/mine.ts";
import { DEFAULT_PATHS, type RepoConfig } from "../src/repo-config.ts";

const config: RepoConfig = {
  owner: "o",
  name: "r",
  historySince: "2024-01-01T00:00:00Z",
  evalSince: "2025-01-01T00:00:00Z",
  ...DEFAULT_PATHS,
};

function node(number: number, createdAt: string, reviews: boolean) {
  return {
    number,
    title: "fix: something",
    body: "",
    createdAt,
    mergedAt: createdAt,
    authorAssociation: "MEMBER",
    author: { login: "alice", __typename: "User" },
    baseRefOid: "base",
    headRefOid: "head",
    mergeCommit: { oid: "merge" },
    ...(reviews
      ? { reviews: { nodes: [{ author: { login: "bob", __typename: "User" }, state: "APPROVED", submittedAt: createdAt, commit: { oid: "head" }, comments: { totalCount: 2 } }] } }
      : {}),
  };
}

const page = (nodes: unknown[], endCursor: string | null) =>
  new Response(JSON.stringify({ data: { repository: { pullRequests: { pageInfo: { hasNextPage: endCursor !== null, endCursor }, nodes } } } }), { status: 200 });

const sentQuery = (call: unknown[]) => (JSON.parse((call[1] as RequestInit).body as string) as { query: string; variables: { after: string | null } });

describe("minePrs", () => {
  it("fetches reviews for the evaluation window only, and stops at the start of history", async () => {
    const fetchMock = vi
      .fn()
      // Evaluation page that also holds the first history PR.
      .mockResolvedValueOnce(page([node(4, "2025-03-01T00:00:00Z", true), node(3, "2024-12-01T00:00:00Z", true)], "c1"))
      .mockResolvedValueOnce(page([node(2, "2024-06-01T00:00:00Z", false), node(1, "2023-06-01T00:00:00Z", false)], "c2"));
    const client = new GitHubClient("t", { fetch: fetchMock });

    const prs = await minePrs(client, config);

    expect(prs.map((pr) => pr.number)).toEqual([4, 3, 2]);
    expect(prs.map((pr) => pr.reviews.length)).toEqual([1, 1, 0]);
    expect(prs[0]!.reviews[0]).toMatchObject({ author: "bob", inlineComments: 2 });

    const [first, second] = fetchMock.mock.calls.map(sentQuery);
    expect(first!.query).toContain("reviews(first: 100)");
    expect(first!.query).toContain("first: 50, after");
    expect(second!.query).not.toContain("reviews");
    expect(second!.query).toContain("first: 100, after");
    expect(second!.variables.after).toBe("c1");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
