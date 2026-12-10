import { appendFileSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";

/**
 * The few parts of the Actions runtime this Action needs, written against the
 * documented environment variables and workflow commands instead of pulling
 * in @actions/core, so the bundle has no third-party code.
 */
export function getInput(name: string, options: { required?: boolean } = {}): string {
  const value = (process.env[`INPUT_${name.replace(/ /g, "_").toUpperCase()}`] ?? "").trim();
  if (options.required && !value) throw new Error(`Input required and not supplied: ${name}`);
  return value;
}

function escapeData(text: string): string {
  return text.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
}

export const log = {
  info: (message: string) => console.log(message),
  notice: (message: string) => console.log(`::notice::${escapeData(message)}`),
  warning: (message: string) => console.log(`::warning::${escapeData(message)}`),
  error: (message: string) => console.log(`::error::${escapeData(message)}`),
};

/** Append `name=value` to a runner file, using a heredoc delimiter that cannot occur in the value. */
function appendKeyValue(file: string | undefined, name: string, value: string): void {
  if (!file) return;
  const delimiter = `ghadelimiter_${randomUUID()}`;
  appendFileSync(file, `${name}<<${delimiter}\n${value}\n${delimiter}\n`);
}

export function setOutput(name: string, value: string): void {
  appendKeyValue(process.env.GITHUB_OUTPUT, name, value);
}

export function appendSummary(markdown: string): void {
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
}

export function readEvent(): { name: string; payload: Record<string, unknown> } {
  const path = process.env.GITHUB_EVENT_PATH;
  if (!path) throw new Error("GITHUB_EVENT_PATH is not set; this must run inside GitHub Actions.");
  return { name: process.env.GITHUB_EVENT_NAME ?? "", payload: JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown> };
}
