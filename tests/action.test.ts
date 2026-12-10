import { describe, expect, it, vi } from "vitest";
import { carryHistory, codePath, decodeData, describeReason, findComment, MARKER, MAX_HISTORY, renderComment, writeComment, type CommentData } from "../src/action/comment.ts";
import { ConfigError, parseConfig } from "../src/action/config.ts";
import { diffFromFiles, fetchDiff } from "../src/action/pr-data.ts";
import { parseUnifiedDiff } from "../src/diff.ts";
import { GitHubClient } from "../src/github.ts";
import { decideVerdict } from "../src/policy.ts";
import type { TrustedFacts } from "../src/types.ts";

describe("parseConfig", () => {
  it("uses defaults and protects the config file itself", () => {
    const { config, warnings } = parseConfig(null, ".github/pr-triage.json");
    expect(config.paths.protectedPaths).toEqual([".github/pr-triage.json"]);
    expect(config.skipDrafts).toBe(true);
    expect(config.policy.calibration).not.toBeNull();
    expect(warnings).toEqual([]);
  });

  it("overrides paths and thresholds, and warns on unknown keys", () => {
    const text = JSON.stringify({ criticalPaths: ["src/auth/**"], reviewThreshold: 0.4, calibration: null, extra: 1 });
    const { config, warnings } = parseConfig(text, "c.json");
    expect(config.paths.criticalPaths).toEqual(["src/auth/**"]);
    expect(config.policy).toMatchObject({ reviewThreshold: 0.4, calibration: null });
    expect(warnings).toEqual(['c.json: unknown key "extra" ignored']);
  });

  it("rejects malformed values", () => {
    expect(() => parseConfig("[]", "c.json")).toThrow(ConfigError);
    expect(() => parseConfig('{"criticalPaths": "src"}', "c.json")).toThrow(/array of glob strings/);
    expect(() => parseConfig('{"reviewThreshold": 2}', "c.json")).toThrow(/from 0 to 1/);
  });
});

describe("diffFromFiles", () => {
  it("rebuilds a diff the parser reads, and lists files without patches", () => {
    const { text, missingPatches } = diffFromFiles([
      { filename: "src/a.js", status: "modified", patch: "@@ -1 +1,2 @@\n-a\n+b\n+c" },
      { filename: "src/new.js", status: "added", patch: "@@ -0,0 +1 @@\n+x" },
      { filename: "img.png", status: "added" },
      { filename: "src/b.js", previous_filename: "src/old.js", status: "renamed", patch: "@@ -1 +1 @@\n-a\n+b" },
    ]);
    expect(missingPatches).toEqual(["img.png"]);
    expect(parseUnifiedDiff(text).map((f) => [f.path, f.status, f.additions, f.deletions])).toEqual([
      ["src/a.js", "modified", 2, 1],
      ["src/new.js", "added", 1, 0],
      ["img.png", "added", 0, 0],
      ["src/b.js", "renamed", 1, 1],
    ]);
  });
});

const json = (status: number, body: unknown) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });

describe("fetchDiff", () => {
  it("falls back to the files API when the diff is too large", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(406, { message: "too_large" }))
      .mockResolvedValueOnce(json(200, [{ filename: "a.js", status: "modified", patch: "@@ -1 +1 @@\n-a\n+b" }]));
    const client = new GitHubClient("t", { fetch: fetchMock });
    const diff = await fetchDiff(client, "o/r", 1);
    expect(diff.source).toBe("files-api");
    expect(fetchMock.mock.calls[1]![0]).toBe("https://api.github.com/repos/o/r/pulls/1/files?per_page=100&page=1");
  });
});

const facts: TrustedFacts = {
  additions: 10, deletions: 2, filesChanged: 2, filesAdded: 0, filesDeleted: 0, filesRenamed: 0,
  topLevelDirs: ["src"], distinctDirs: 1, testsChanged: false, docsOnly: false,
  criticalPathMatches: [], sharedDirMatches: [], authorPriorMergedPrs: 4, authorIsMaintainer: true,
};

describe("renderComment", () => {
  const verdict = decideVerdict(
    { requireHuman: true, minRisk: "high", reasons: ["protected-path:.github/workflows/ci.yml"] },
    null,
    { calibration: null, reviewThreshold: 0.3, concernThreshold: 0.5 },
    "SubQ 503 overloaded_error: busy",
  );
  const body = renderComment({
    verdict, facts, features: { x: 1 }, model: "subq-snap-1.3", promptVersion: "v2", actionVersion: "0.2.0",
    policyVersion: "1", headSha: "abcdef1234", assessedAt: "2026-12-10T00:00:00Z", history: [], calibrated: true,
  });

  it("leads with both verdicts and explains the reasons", () => {
    expect(body.startsWith(MARKER)).toBe(true);
    expect(body).toContain("### Human sign-off recommended · Review needed: unknown · Risk: high");
    expect(body).toContain("- Changes a protected path (CI, ownership or triage config): `.github/workflows/ci.yml`");
    expect(body).toContain("The decision model failed");
  });

  it("round-trips the hidden data block", () => {
    expect(decodeData(body)).toMatchObject({ headSha: "abcdef1234", policyVersion: "1", history: [], features: { x: 1 }, verdict: { risk: "high" } });
  });

  it("returns null for a missing or corrupted data block instead of throwing", () => {
    expect(decodeData("no data")).toBeNull();
    expect(decodeData("<!-- pr-triage:data not-base64-json -->")).toBeNull();
  });

  it("keeps hostile file names inside a code span", () => {
    expect(codePath("a`b\n# heading")).toBe("`a?b?# heading`");
    expect(describeReason("critical-path:a,b,c,d,e,f,g")).toContain("and 2 more");
  });
});

describe("carryHistory", () => {
  const data = (headSha: string, history: CommentData["history"] = undefined, p = 0.4): CommentData => ({
    version: "0.1.0",
    model: "m",
    promptVersion: "v2",
    headSha,
    verdict: decideVerdict({ requireHuman: false, minRisk: "low", reasons: [] }, { review_needed: { type: "noul", noul: p } }, { calibration: null, reviewThreshold: 0.3, concernThreshold: 0.5 }),
    features: {},
    ...(history ? { history } : {}),
  });

  it("starts empty and adds the previous verdict on a new commit", () => {
    expect(carryHistory(null, "b")).toEqual([]);
    const history = carryHistory(data("a"), "b");
    expect(history).toEqual([
      { headSha: "a", assessedAt: null, version: "0.1.0", policyVersion: "1", reviewNeeded: { recommended: true, probability: 0.4 }, humanSignoff: { recommended: false, reasons: [] }, risk: "low" },
    ]);
  });

  it("does not add a rerun on the same commit", () => {
    expect(carryHistory(data("a"), "a")).toEqual([]);
  });

  it("keeps the first assessment when the history is full", () => {
    const full = Array.from({ length: MAX_HISTORY }, (_, i) => carryHistory(data(`c${i}`), "x")[0]!);
    const history = carryHistory(data("latest", full), "next");
    expect(history).toHaveLength(MAX_HISTORY);
    expect(history[0]!.headSha).toBe("c0");
    expect(history.at(-1)!.headSha).toBe("latest");
  });
});

describe("findComment and writeComment", () => {
  it("finds the bot's marked comment and ignores a person's copy of the marker", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        json(200, [
          { id: 1, body: `${MARKER} pasted by a person`, user: { login: "mallory", type: "User" } },
          { id: 2, body: `${MARKER} old verdict`, user: { login: "github-actions[bot]", type: "Bot" } },
        ]),
      )
      .mockResolvedValueOnce(json(200, { id: 2 }));
    const client = new GitHubClient("t", { fetch: fetchMock });
    const existing = await findComment(client, "o/r", 5);
    expect(existing).toEqual({ id: 2, body: `${MARKER} old verdict` });
    expect(await writeComment(client, "o/r", 5, existing!.id, "new")).toBe("updated");
    expect(fetchMock.mock.calls[1]![0]).toBe("https://api.github.com/repos/o/r/issues/comments/2");
    expect(fetchMock.mock.calls[1]![1]).toMatchObject({ method: "PATCH" });
  });

  it("creates a comment when none exists", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(json(200, [])).mockResolvedValueOnce(json(201, { id: 9 }));
    const client = new GitHubClient("t", { fetch: fetchMock });
    expect(await findComment(client, "o/r", 5)).toBeNull();
    expect(await writeComment(client, "o/r", 5, null, "new")).toBe("created");
    expect(fetchMock.mock.calls[1]![1]).toMatchObject({ method: "POST" });
  });
});
