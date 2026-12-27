import { describe, expect, it, vi } from "vitest";
import { GitHubClient } from "../src/github.ts";
import { fetchReviewComments, toReviewComment, type ApiReviewComment } from "../src/review-comments.ts";

function apiComment(overrides: Partial<ApiReviewComment> = {}): ApiReviewComment {
  return {
    id: 1,
    path: "lib/rules/no-foo.js",
    user: { login: "reviewer", type: "User" },
    created_at: "2024-03-02T00:00:00Z",
    original_commit_id: "c1",
    original_line: 49,
    side: "RIGHT",
    subject_type: "line",
    ...overrides,
  };
}

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

describe("toReviewComment", () => {
  it("marks a comment without in_reply_to_id as the start of a thread", () => {
    expect(toReviewComment(apiComment())).toEqual({
      id: 1,
      path: "lib/rules/no-foo.js",
      author: "reviewer",
      authorIsBot: false,
      createdAt: "2024-03-02T00:00:00Z",
      inReplyToId: null,
      originalCommitOid: "c1",
      originalLine: 49,
      side: "RIGHT",
    });
  });

  it("keeps the comment a reply answers", () => {
    expect(toReviewComment(apiComment({ id: 2, in_reply_to_id: 1 })).inReplyToId).toBe(1);
  });

  it("recognises bots by account type and by login", () => {
    expect(toReviewComment(apiComment({ user: { login: "helper", type: "Bot" } })).authorIsBot).toBe(true);
    expect(toReviewComment(apiComment({ user: { login: "helper[bot]", type: "User" } })).authorIsBot).toBe(true);
  });

  it("names a deleted account ghost", () => {
    expect(toReviewComment(apiComment({ user: null }))).toMatchObject({ author: "ghost", authorIsBot: false });
  });

  it("has no line for a comment on the whole file", () => {
    expect(toReviewComment(apiComment({ subject_type: "file", original_line: 1 })).originalLine).toBeNull();
  });
});

describe("fetchReviewComments", () => {
  it("reads pages until one comes back short", async () => {
    const fullPage = Array.from({ length: 100 }, (_, index) => apiComment({ id: index + 1 }));
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(fullPage))
      .mockResolvedValueOnce(json([apiComment({ id: 101, path: "docs/a.md" })]));
    const client = new GitHubClient("t", { fetch: fetchMock });

    const { comments, complete } = await fetchReviewComments(client, { owner: "o", name: "r" }, 7);

    expect(complete).toBe(true);
    expect(comments).toHaveLength(101);
    expect(comments.at(-1)!.path).toBe("docs/a.md");
    expect(fetchMock.mock.calls.map((call) => call[0])).toEqual([
      "https://api.github.com/repos/o/r/pulls/7/comments?per_page=100&page=1",
      "https://api.github.com/repos/o/r/pulls/7/comments?per_page=100&page=2",
    ]);
  });
});
