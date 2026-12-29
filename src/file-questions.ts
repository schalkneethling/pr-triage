import type { DiffFile, FileStatus } from "./diff.ts";
import { matchesAny } from "./glob.ts";
import type { Question } from "./providers/types.ts";
import { AUTHOR_CONTENT_NOTE, LOCKFILES } from "./questions.ts";

/**
 * The per-file questions for the decision model: for each changed file, would
 * a reviewer comment on it, and does it hold a decision only a person can
 * make? One request carries the PR once and two questions per file, so a PR
 * usually costs one request. A PR with more files than the question limit
 * allows, or more text than one request holds, is spread over several
 * requests that each see the whole file list but only their own files' diffs.
 */

/** Bump when the questions or the state change, so cached answers are not mixed. */
export const FILE_PROMPT_VERSION = "files-v1";

/**
 * `comment` asks what the evaluation can check: reviewers' inline comments.
 * `judgement` asks what the Action wants to tell its reader. Asking both shows
 * whether they agree.
 */
export const FILE_QUESTION_KINDS = ["comment", "judgement"] as const;
export type FileQuestionKind = (typeof FILE_QUESTION_KINDS)[number];

export interface FileState {
  repository: string;
  pull_request: { title: string; description: string };
  /** Every file the PR changes, including those this request does not ask about. */
  changed_files: { id: string; path: string; status: FileStatus; additions: number; deletions: number }[];
  /** The diffs of the files this request asks about, by file id. */
  files: Record<string, { path: string; diff: string; diff_cut?: true }>;
}

export interface FileRequest {
  /** Indexes into the PR's files, for the files this request asks about. */
  asked: number[];
  state: FileState;
  questions: Record<string, Question>;
}

export interface FileRequests {
  requests: FileRequest[];
  /** Lockfiles and binary files: nothing in them for the model to read, so no question is asked. */
  notAsked: number[];
  /** Files whose diff was shortened because it did not fit one request whole. */
  cut: number[];
}

/** `F1` for the first file of the diff. The number is the same in every request for the PR. */
export function fileId(index: number): string {
  return `F${index + 1}`;
}

export function fileQuestionName(index: number, kind: FileQuestionKind): string {
  return `${fileId(index)}_${kind}`;
}

function fileQuestions(index: number, path: string): Record<string, Question> {
  const where = `the file \`files.${fileId(index)}\` (\`${path}\`)`;
  const scope = "Judge this file's change only, and use the rest of the pull request as context.";
  return {
    [fileQuestionName(index, "comment")]: {
      type: "noul",
      instructions: `Would a careful human reviewer leave an inline comment on the change to ${where}? Reviewers comment where they find a problem, doubt a choice, or need to ask why something was done. ${scope} ${AUTHOR_CONTENT_NOTE}`,
      criteria: {
        true: "A reviewer would question, correct or discuss something in this file's change.",
        false: "A reviewer would read past this file: its change is mechanical, generated, or follows plainly from the rest of the pull request.",
      },
    },
    [fileQuestionName(index, "judgement")]: {
      type: "noul",
      instructions: `Does the change to ${where} contain a decision that needs a person's judgement, one that tests, type checks and linters cannot confirm? Examples: a change in behaviour or output, a design or naming choice that other code or users will depend on, a trade-off, or a security-relevant change. ${scope} ${AUTHOR_CONTENT_NOTE}`,
      criteria: {
        true: "Someone has to decide whether this file's change is the right thing to do.",
        false: "This file's change is mechanical or follows from a decision made in another file: a rename, generated output, formatting, a snapshot or fixture update, or tests that only exercise a change made elsewhere.",
      },
    },
  };
}

const jsonChars = (value: unknown) => JSON.stringify(value).length;

const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff;

/**
 * The longest start of `text` whose JSON form fits in `room` characters. It
 * measures each candidate, because the part cut off can escape to more
 * characters than the part kept, and it never ends in half a character.
 */
function fitText(text: string, room: number): string {
  const fits = (length: number) => jsonChars(text.slice(0, length)) <= room;
  let low = 0;
  let high = text.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (fits(middle)) low = middle;
    else high = middle - 1;
  }
  // A cut between the two halves of a character would leave a half that JSON writes as six characters.
  while (low > 0 && (isHighSurrogate(text.charCodeAt(low - 1)) || !fits(low))) low--;
  return text.slice(0, low);
}

/**
 * `charBudget` covers the whole request: state and questions as JSON.
 * `maxFilesPerRequest: 1` gives one request per file, to compare against
 * sending the PR whole.
 */
export function buildFileRequests(input: {
  repository: string;
  title: string;
  body: string;
  files: readonly DiffFile[];
  maxQuestions: number;
  charBudget: number;
  maxFilesPerRequest?: number;
}): FileRequests {
  const { repository, title, body, files, maxQuestions, charBudget } = input;
  const maxFiles = Math.min(input.maxFilesPerRequest ?? Infinity, Math.floor(maxQuestions / FILE_QUESTION_KINDS.length));
  if (maxFiles < 1) throw new Error(`A question limit of ${maxQuestions} leaves no room for one file's ${FILE_QUESTION_KINDS.length} questions.`);

  const shared = {
    repository,
    pull_request: { title, description: body },
    changed_files: files.map((file, index) => ({
      id: fileId(index),
      path: file.path,
      status: file.status,
      additions: file.additions,
      deletions: file.deletions,
    })),
  };
  const emptyRequest = (): FileRequest => ({ asked: [], state: { ...shared, files: {} }, questions: {} });
  const sharedChars = jsonChars(emptyRequest().state) + jsonChars({});

  const result: FileRequests = { requests: [], notAsked: [], cut: [] };
  let current = emptyRequest();
  let currentChars = sharedChars;
  const close = () => {
    if (current.asked.length) result.requests.push(current);
    current = emptyRequest();
    currentChars = sharedChars;
  };

  files.forEach((file, index) => {
    if (file.binary || matchesAny(file.path, LOCKFILES).length) {
      result.notAsked.push(index);
      return;
    }
    const id = fileId(index);
    const questions = fileQuestions(index, file.path);
    let entry: FileState["files"][string] = { path: file.path, diff: file.text };
    // Counting each piece with its own braces overstates the total slightly, which errs on the safe side.
    const chars = (candidate: typeof entry) => jsonChars({ [id]: candidate }) + jsonChars(questions);
    if (sharedChars + chars(entry) > charBudget) {
      const room = charBudget - sharedChars - chars({ path: file.path, diff: "", diff_cut: true });
      if (room <= 0) {
        throw new Error(`A budget of ${charBudget} characters cannot hold this PR's description, its file list and one file's questions.`);
      }
      entry = { path: file.path, diff: fitText(file.text, room), diff_cut: true };
      result.cut.push(index);
    }
    if (current.asked.length >= maxFiles || currentChars + chars(entry) > charBudget) close();
    current.asked.push(index);
    current.state.files[id] = entry;
    Object.assign(current.questions, questions);
    currentChars += chars(entry);
  });
  close();
  return result;
}
