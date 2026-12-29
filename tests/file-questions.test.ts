import { describe, expect, it } from "vitest";
import { parseUnifiedDiff } from "../src/diff.ts";
import { buildFileRequests, fileId, FILE_QUESTION_KINDS, type FileRequest } from "../src/file-questions.ts";

const fileDiff = (path: string, lines: number) =>
  `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1,${lines} @@\n${"+x\n".repeat(lines)}`;
const binaryDiff = (path: string) => `diff --git a/${path} b/${path}\nBinary files a/${path} and b/${path} differ\n`;

const requestChars = (request: FileRequest) => JSON.stringify(request.state).length + JSON.stringify(request.questions).length;
const filesIn = (request: FileRequest) => Object.keys(request.state.files);

const base = { repository: "eslint/eslint", title: "fix: something", body: "Why.", maxQuestions: 256, charBudget: 900_000 };

describe("buildFileRequests", () => {
  const files = parseUnifiedDiff([fileDiff("lib/a.js", 3), fileDiff("tests/a.test.js", 2), fileDiff("docs/a.md", 1)].join(""));

  it("asks every question about every file in one request when they fit", () => {
    const { requests, notAsked, cut } = buildFileRequests({ ...base, files });
    expect(requests).toHaveLength(1);
    expect(notAsked).toEqual([]);
    expect(cut).toEqual([]);
    const [request] = requests;
    expect(request!.asked).toEqual([0, 1, 2]);
    expect(filesIn(request!)).toEqual(["F1", "F2", "F3"]);
    expect(Object.keys(request!.questions)).toEqual(["F1_comment", "F1_judgement", "F2_comment", "F2_judgement", "F3_comment", "F3_judgement"]);
    expect(request!.state.files.F2).toEqual({ path: "tests/a.test.js", diff: files[1]!.text });
  });

  it("names the file's field and path in each question, and asks a yes or no question", () => {
    const { requests } = buildFileRequests({ ...base, files });
    for (const kind of FILE_QUESTION_KINDS) {
      const question = requests[0]!.questions[`F2_${kind}`]!;
      expect(question.type).toBe("noul");
      expect(question.instructions).toContain("`files.F2`");
      expect(question.instructions).toContain("`tests/a.test.js`");
    }
  });

  it("lists every changed file of the PR in every request", () => {
    const { requests } = buildFileRequests({ ...base, files, maxFilesPerRequest: 1 });
    expect(requests).toHaveLength(3);
    for (const request of requests) {
      expect(request.state.changed_files).toEqual([
        { id: "F1", path: "lib/a.js", status: "modified", additions: 3, deletions: 0 },
        { id: "F2", path: "tests/a.test.js", status: "modified", additions: 2, deletions: 0 },
        { id: "F3", path: "docs/a.md", status: "modified", additions: 1, deletions: 0 },
      ]);
    }
    expect(requests.map((request) => request.asked)).toEqual([[0], [1], [2]]);
    expect(requests.map(filesIn)).toEqual([["F1"], ["F2"], ["F3"]]);
  });

  it("asks nothing about lockfiles and binary files, but still lists them", () => {
    const mixed = parseUnifiedDiff([fileDiff("package-lock.json", 500), fileDiff("lib/a.js", 3), binaryDiff("docs/logo.png")].join(""));
    const { requests, notAsked } = buildFileRequests({ ...base, files: mixed });
    expect(notAsked).toEqual([0, 2]);
    expect(requests).toHaveLength(1);
    expect(requests[0]!.asked).toEqual([1]);
    expect(filesIn(requests[0]!)).toEqual(["F2"]);
    expect(Object.keys(requests[0]!.questions)).toEqual(["F2_comment", "F2_judgement"]);
    expect(requests[0]!.state.changed_files.map((file) => file.id)).toEqual(["F1", "F2", "F3"]);
  });

  it("starts a new request when the question limit is reached", () => {
    const { requests } = buildFileRequests({ ...base, files, maxQuestions: 5 });
    expect(requests.map((request) => request.asked)).toEqual([[0, 1], [2]]);
    for (const request of requests) expect(Object.keys(request.questions).length).toBeLessThanOrEqual(5);
  });

  it("starts a new request when the character budget is reached", () => {
    const large = parseUnifiedDiff([fileDiff("lib/a.js", 2000), fileDiff("lib/b.js", 2000), fileDiff("lib/c.js", 2000)].join(""));
    const charBudget = 14_000;
    const { requests, cut } = buildFileRequests({ ...base, files: large, charBudget });
    expect(cut).toEqual([]);
    expect(requests.map((request) => request.asked)).toEqual([[0], [1], [2]]);
    for (const request of requests) expect(requestChars(request)).toBeLessThanOrEqual(charBudget);
  });

  it("cuts a file that is too large for one request, and says so", () => {
    const large = parseUnifiedDiff([fileDiff("lib/huge.js", 5000), fileDiff("lib/a.js", 3)].join(""));
    const charBudget = 8_000;
    const { requests, cut } = buildFileRequests({ ...base, files: large, charBudget });
    expect(cut).toEqual([0]);
    const huge = requests.find((request) => request.asked.includes(0))!;
    expect(requestChars(huge)).toBeLessThanOrEqual(charBudget);
    expect(huge.state.files.F1!.diff.length).toBeLessThan(large[0]!.text.length);
    expect(huge.state.files.F1!.diff_cut).toBe(true);
    expect(requests.flatMap((request) => request.asked).sort()).toEqual([0, 1]);
  });

  it("keeps as much of a cut file as fits, however unevenly its text escapes", () => {
    // The quotes take two characters each in JSON, so the end of this file costs twice what its start does.
    const line = "x".repeat(20_000) + '"'.repeat(80_000);
    const uneven = parseUnifiedDiff(`diff --git a/lib/q.js b/lib/q.js\n--- a/lib/q.js\n+++ b/lib/q.js\n@@ -1 +1 @@\n+${line}\n`);
    const charBudget = 30_000;
    const { requests, cut } = buildFileRequests({ ...base, files: uneven, charBudget });
    expect(cut).toEqual([0]);
    const used = requestChars(requests[0]!);
    expect(used).toBeLessThanOrEqual(charBudget);
    expect(charBudget - used).toBeLessThan(20);
  });

  it("never cuts a file in the middle of a character", () => {
    const emoji = parseUnifiedDiff(`diff --git a/lib/e.js b/lib/e.js\n--- a/lib/e.js\n+++ b/lib/e.js\n@@ -1 +1 @@\n+${"😀".repeat(20_000)}\n`);
    for (const charBudget of [9_000, 9_001, 9_002, 9_003]) {
      const { requests } = buildFileRequests({ ...base, files: emoji, charBudget });
      const diff = requests[0]!.state.files.F1!.diff;
      expect(diff.isWellFormed()).toBe(true);
      expect(requestChars(requests[0]!)).toBeLessThanOrEqual(charBudget);
    }
  });

  it("keeps question names within SubQ's 100 characters", () => {
    expect(`${fileId(99_999)}_judgement`.length).toBeLessThanOrEqual(100);
  });

  it("refuses a budget too small for the PR's own description", () => {
    expect(() => buildFileRequests({ ...base, files, body: "x".repeat(10_000), charBudget: 5_000 })).toThrow(/budget/);
  });
});
