import { describe, expect, it } from "vitest";
import { parseSlug, repoConfig } from "../src/repo-config.ts";
import { fileKind, renderScreen, reviewerCommentedPaths, summariseScreen, toScreenedPr, type ScreenedPr } from "../src/screen.ts";

function screened(overrides: Partial<ScreenedPr> = {}): ScreenedPr {
  return {
    number: 1,
    createdAt: "2026-01-01T00:00:00Z",
    author: "alice",
    authorIsBot: false,
    changedFiles: 1,
    paths: ["src/a.ts"],
    threads: [],
    ...overrides,
  };
}

const thread = (path: string, startedBy: string, startedByBot = false) => ({ path, startedBy, startedByBot });

describe("fileKind", () => {
  it("groups files by extension, whatever the case", () => {
    expect(fileKind("templates/base.html")).toBe("markup");
    expect(fileKind("components/button/template.njk")).toBe("markup");
    expect(fileKind("web/css/Main.SCSS")).toBe("styles");
    expect(fileKind("src/App.svelte")).toBe("component");
    expect(fileKind("src/a.test.tsx")).toBe("typescript");
    expect(fileKind("cmd/main.go")).toBe("go");
    expect(fileKind("crates/core/src/lib.rs")).toBe("rust");
    expect(fileKind("README.md")).toBe("docs");
  });

  it("calls files without a known extension other", () => {
    expect(fileKind("Makefile")).toBe("other");
    expect(fileKind(".gitignore")).toBe("other");
    expect(fileKind("some.dir/LICENSE")).toBe("other");
  });
});

describe("toScreenedPr", () => {
  it("names who started each thread and tolerates missing files and authors", () => {
    const pr = toScreenedPr({
      number: 7,
      createdAt: "2026-01-01T00:00:00Z",
      changedFiles: 250,
      author: null,
      files: null,
      reviewThreads: {
        nodes: [
          { path: "a.go", comments: { nodes: [{ author: { login: "reviewer", __typename: "User" } }] } },
          { path: "b.go", comments: { nodes: [{ author: { login: "helper", __typename: "Bot" } }] } },
          { path: "c.go", comments: { nodes: [] } },
        ],
      },
    });
    expect(pr).toMatchObject({ author: "ghost", authorIsBot: false, changedFiles: 250, paths: [] });
    expect(pr.threads).toEqual([thread("a.go", "reviewer"), thread("b.go", "helper", true), thread("c.go", "ghost")]);
  });
});

describe("reviewerCommentedPaths", () => {
  it("counts each file once and leaves out threads the author or a bot started", () => {
    const pr = screened({
      threads: [thread("a.ts", "bob"), thread("a.ts", "carol"), thread("b.ts", "alice"), thread("c.ts", "helper[bot]", true)],
    });
    expect(reviewerCommentedPaths(pr)).toEqual(["a.ts"]);
  });
});

describe("summariseScreen", () => {
  const prs = [
    // Large, with a reviewer thread: usable.
    screened({
      number: 4,
      createdAt: "2026-03-01T00:00:00Z",
      changedFiles: 6,
      paths: ["a.css", "b.css", "c.html", "d.ts", "e.ts", "f.go"],
      threads: [thread("a.css", "bob"), thread("c.html", "bob")],
    }),
    // Large, but only a bot commented.
    screened({ number: 3, createdAt: "2026-02-01T00:00:00Z", changedFiles: 5, paths: ["a.rs"], threads: [thread("a.rs", "helper", true)] }),
    // Small, with a reviewer thread.
    screened({ number: 2, createdAt: "2026-01-15T00:00:00Z", threads: [thread("src/a.ts", "bob")] }),
    // Written by a bot: left out of every share.
    screened({ number: 1, author: "dependabot[bot]", authorIsBot: true, changedFiles: 9, paths: ["package.json"] }),
  ];
  const summary = summariseScreen(prs);

  it("measures shares against PRs written by people", () => {
    expect(summary).toMatchObject({ sampled: 4, humanAuthored: 3, oldest: "2026-01-01T00:00:00Z", newest: "2026-03-01T00:00:00Z" });
    expect(summary.large).toBeCloseTo(2 / 3);
    expect(summary.reviewerThreads).toBeCloseTo(2 / 3);
    expect(summary.botThreads).toBeCloseTo(1 / 3);
  });

  it("counts only large PRs with a reviewer thread as usable", () => {
    expect(summary).toMatchObject({ usable: 1, medianFiles: 6, medianCommentedFiles: 2 });
  });

  it("splits changed and commented files by type", () => {
    // 8 changed files across the three human PRs: 2 css, 1 html, 3 ts, 1 go, 1 rs.
    expect(summary.changedByKind.styles).toBeCloseTo(2 / 8);
    expect(summary.changedByKind.typescript).toBeCloseTo(3 / 8);
    expect(summary.commentedFiles).toBe(3);
    expect(summary.commentedByKind.styles).toBeCloseTo(1 / 3);
    expect(summary.commentedByKind.markup).toBeCloseTo(1 / 3);
    expect(summary.commentedByKind.rust).toBe(0);
  });

  it("returns zeros for an empty sample", () => {
    expect(summariseScreen([])).toMatchObject({ sampled: 0, humanAuthored: 0, oldest: null, large: 0, usable: 0, humanPrsPerMonth: 0 });
  });

  it("counts the PRs whose files or threads were cut at 100, and says so under the tables", () => {
    const paths = Array.from({ length: 100 }, (_unused, i) => `src/${i}.ts`);
    const manyFiles = screened({ number: 5, changedFiles: 250, paths });
    const manyThreads = screened({ number: 6, threads: Array.from({ length: 100 }, () => thread("src/a.ts", "helper", true)) });
    const cut = summariseScreen([manyFiles, manyThreads, screened({ number: 7 })]);
    expect(cut.truncated).toBe(2);
    expect(summary.truncated).toBe(0);
    expect(renderScreen([{ slug: "o/r", summary: cut }])).toContain(
      "o/r: 2 of the sampled PRs have more than 100 changed files or at least 100 review threads. Only the first 100 of each are counted.",
    );
    expect(renderScreen([{ slug: "o/r", summary }])).not.toContain("Only the first 100");
  });

  it("renders one row per repository in each table", () => {
    const text = renderScreen([{ slug: "o/r", summary }]);
    expect(text.match(/^\| o\/r \|/gm)).toHaveLength(3);
  });
});

describe("repository slugs", () => {
  it("splits owner and name", () => {
    expect(parseSlug("go-gitea/gitea")).toEqual({ owner: "go-gitea", name: "gitea" });
  });

  it("rejects text that is not owner/name", () => {
    expect(() => parseSlug("eslint")).toThrow(/owner\/name/);
    expect(() => parseSlug("a/b/c")).toThrow(/owner\/name/);
    expect(() => parseSlug("../etc/passwd")).toThrow(/owner\/name/);
  });

  it("finds a configured repository and names the known ones otherwise", () => {
    expect(repoConfig("eslint/eslint").name).toBe("eslint");
    expect(() => repoConfig("o/r")).toThrow(/Known: eslint\/eslint/);
  });
});
