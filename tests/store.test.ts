import { mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readJson, writeJson, writeText } from "../src/store.ts";

describe("writing a cache file", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "pr-triage-store-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("creates the folder, writes the file and leaves nothing else behind", async () => {
    const path = join(dir, "nested", "answers.json");
    await writeJson(path, { number: 7 });
    expect(await readJson(path)).toEqual({ number: 7 });
    expect(await readdir(join(dir, "nested"))).toEqual(["answers.json"]);
  });

  it("replaces an earlier file whole", async () => {
    const path = join(dir, "report.md");
    await writeText(path, "a much longer first version\n");
    await writeText(path, "second\n");
    expect(await readFile(path, "utf8")).toBe("second\n");
  });

  it("leaves no half-written file when the write cannot finish", async () => {
    // A folder already sits where the file should go, so the last step fails.
    const path = join(dir, "answers.json");
    await mkdir(join(path, "in-the-way"), { recursive: true });
    await expect(writeJson(path, { number: 7 })).rejects.toThrow();
    expect(await readdir(dir)).toEqual(["answers.json"]);
  });
});
