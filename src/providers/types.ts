/**
 * The port every decision provider implements. It is shaped like the
 * "System One" contract that both SubQ (Snap) and TypeSafe (Jev) expose:
 * one shared state, many named questions, one typed answer per question.
 */
export type Question =
  | { type: "noul"; instructions: string; criteria?: { true?: string; false?: string } }
  | { type: "choice"; instructions: string; criteria: Record<string, string | null> }
  | { type: "score"; instructions: string; criteria: string[] };

export type Answer =
  | { type: "noul"; noul: number }
  | { type: "choice"; choice: string; probabilities: Record<string, number>; confidence: number }
  | {
      type: "score";
      score: number;
      legend: Record<string, string>;
      probabilities: Record<string, number>;
      confidence: number;
    };

export interface DecisionRequest {
  state: unknown;
  questions: Record<string, Question>;
}

export interface DecisionResult {
  model: string;
  answers: Record<string, Answer>;
  inputTokens: number;
}

export interface DecisionCapabilities {
  maxQuestions: number;
  maxStateTokens: number;
}

export interface DecisionProvider {
  readonly id: string;
  readonly model: string;
  readonly capabilities: DecisionCapabilities;
  decide(request: DecisionRequest): Promise<DecisionResult>;
}

export class DecisionError extends Error {
  readonly status: number | null;
  readonly errorType: string;
  readonly retryable: boolean;
  constructor(message: string, options: { status: number | null; errorType: string; retryable: boolean }) {
    super(message);
    this.name = "DecisionError";
    this.status = options.status;
    this.errorType = options.errorType;
    this.retryable = options.retryable;
  }
}

/** Check the answers match the questions asked, so callers can trust the types. */
export function validateAnswers(request: DecisionRequest, answers: Record<string, unknown>): Record<string, Answer> {
  const checked: Record<string, Answer> = {};
  for (const [name, question] of Object.entries(request.questions)) {
    const answer = answers[name] as Partial<Answer> | undefined;
    const fail = (why: string) => {
      throw new DecisionError(`Answer "${name}" ${why}`, { status: null, errorType: "invalid_answer", retryable: false });
    };
    if (!answer || answer.type !== question.type) fail(`is missing or not a ${question.type}`);
    if (answer!.type === "noul") {
      const p = (answer as { noul: unknown }).noul;
      if (typeof p !== "number" || p < 0 || p > 1) fail("has no probability in [0, 1]");
    }
    if (answer!.type === "score" || answer!.type === "choice") {
      if (typeof (answer as { probabilities?: unknown }).probabilities !== "object") fail("has no probabilities");
    }
    checked[name] = answer as Answer;
  }
  return checked;
}
