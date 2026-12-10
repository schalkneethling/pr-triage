export type FileStatus = "added" | "deleted" | "renamed" | "modified";

export interface DiffFile {
  path: string;
  previousPath: string | null;
  status: FileStatus;
  additions: number;
  deletions: number;
  binary: boolean;
  /** The file's full section of the unified diff, header included. */
  text: string;
}

/** Split a `git diff` style unified diff into per-file sections with stats. */
export function parseUnifiedDiff(diff: string): DiffFile[] {
  const files: DiffFile[] = [];
  const sections = diff.split(/^(?=diff --git )/m).filter((s) => s.startsWith("diff --git "));
  for (const text of sections) {
    const header = /^diff --git a\/(.+?) b\/(.+)$/m.exec(text);
    if (!header) continue;
    let path = header[2]!;
    let previousPath: string | null = null;
    let status: FileStatus = "modified";
    if (/^new file mode/m.test(text)) status = "added";
    else if (/^deleted file mode/m.test(text)) status = "deleted";
    const renameFrom = /^rename from (.+)$/m.exec(text);
    const renameTo = /^rename to (.+)$/m.exec(text);
    if (renameFrom && renameTo) {
      status = "renamed";
      previousPath = renameFrom[1]!;
      path = renameTo[1]!;
    }
    let additions = 0;
    let deletions = 0;
    let inHunk = false;
    for (const line of text.split("\n")) {
      if (line.startsWith("@@")) inHunk = true;
      else if (!inHunk) continue;
      else if (line.startsWith("+")) additions++;
      else if (line.startsWith("-")) deletions++;
    }
    files.push({ path, previousPath, status, additions, deletions, binary: /^Binary files /m.test(text), text });
  }
  return files;
}
