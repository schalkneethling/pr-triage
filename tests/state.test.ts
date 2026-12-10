import { describe, expect, it } from "vitest";
import { parseUnifiedDiff } from "../src/diff.ts";
import { computeFeatures } from "../src/features.ts";
import { buildState, QUESTIONS } from "../src/questions.ts";
import { eslintConfig } from "../src/repo-config.ts";
import { pr } from "./fixtures.ts";

const fileDiff = (path: string, lines: number) =>
  `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1,${lines} @@\n${"+x\n".repeat(lines)}`;

describe("buildState", () => {
  const diff = [fileDiff("docs/a.md", 50), fileDiff("lib/linter/linter.js", 10), fileDiff("package-lock.json", 500)].join("");
  const files = parseUnifiedDiff(diff);
  const facts = computeFeatures({ pr: pr(), files, diffSource: "head", diffChars: diff.length, priorMerged: 1, config: eslintConfig }).facts;

  it("summarises lockfiles and keeps everything else when it fits", () => {
    const built = buildState({ repository: "eslint/eslint", title: "t", body: "", files, facts, config: eslintConfig, charBudget: 1_000_000 });
    expect(built.truncated).toBe(false);
    expect(built.state.diff).toContain("(lockfile diff omitted: +500 -0 lines)");
    expect(built.state.diff).not.toContain("+x\n".repeat(500));
  });

  it("keeps critical paths first and lists what it drops", () => {
    const linterChars = files.find((f) => f.path === "lib/linter/linter.js")!.text.length;
    const built = buildState({ repository: "eslint/eslint", title: "t", body: "", files, facts, config: eslintConfig, charBudget: linterChars + 10 });
    expect(built.truncated).toBe(true);
    expect(built.omittedFiles).toEqual(["docs/a.md"]);
    expect(built.state.diff).toContain("lib/linter/linter.js");
    expect(built.state.omitted_from_diff).toEqual(["docs/a.md"]);
  });
});

describe("QUESTIONS", () => {
  it("fits SubQ's limits", () => {
    const names = Object.keys(QUESTIONS);
    expect(names.length).toBeLessThanOrEqual(256);
    for (const name of names) expect(name.length).toBeLessThanOrEqual(100);
    for (const q of Object.values(QUESTIONS)) {
      if (q.type === "score") expect(q.criteria.length).toBeGreaterThanOrEqual(2);
      if (q.type === "score") expect(q.criteria.length).toBeLessThanOrEqual(10);
    }
  });
});
