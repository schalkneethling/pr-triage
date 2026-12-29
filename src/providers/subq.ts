import { backoffDelay, withRetry } from "../retry.ts";
import {
  DecisionError,
  validateAnswers,
  type DecisionProvider,
  type DecisionRequest,
  type DecisionResult,
} from "./types.ts";

const ENDPOINT = "https://api.subq.ai/v1/systemone";
/** Pinned so results stay comparable; `subq-snap-latest` would move under us. */
export const SNAP_MODEL = "subq-snap-1.3";

/** Statuses worth retrying. SubQ sends no Retry-After, so back off with jitter. */
const RETRYABLE = new Set([429, 500, 502, 503, 504, 529]);

interface SubqErrorBody {
  detail?: { error_type?: string; message?: string };
}

export interface SubqOptions {
  apiKey: string;
  model?: string;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  attempts?: number;
  /**
   * Called before each HTTP attempt of a request, with 0 for the first and 1
   * for the first retry. Throw to stop that attempt from being sent, which is
   * how a caller caps the requests a run may send.
   */
  beforeAttempt?: (attempt: number) => void;
}

export function createSubqProvider(options: SubqOptions): DecisionProvider {
  if (!options.apiKey) throw new Error("SUBQ_API_KEY is empty. Run through `varlock run`.");
  const apiKey = options.apiKey;
  const model = options.model ?? SNAP_MODEL;
  const doFetch = options.fetch ?? fetch;

  async function once(request: DecisionRequest): Promise<DecisionResult> {
    let response: Response;
    try {
      response = await doFetch(ENDPOINT, {
        method: "POST",
        headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
        body: JSON.stringify({ model, state: request.state, questions: request.questions }),
      });
    } catch (error) {
      throw new DecisionError(`SubQ request failed: ${(error as Error).message}`, {
        status: null,
        errorType: "network_error",
        retryable: true,
      });
    }
    if (!response.ok) {
      const body = (await response.json().catch(() => ({}))) as SubqErrorBody;
      throw new DecisionError(
        `SubQ ${response.status} ${body.detail?.error_type ?? ""}: ${body.detail?.message ?? response.statusText}`,
        {
          status: response.status,
          errorType: body.detail?.error_type ?? `http_${response.status}`,
          retryable: RETRYABLE.has(response.status),
        },
      );
    }
    const body = (await response.json()) as {
      model: string;
      answers: Record<string, unknown>;
      usage?: { input_tokens?: number };
    };
    return {
      model: body.model,
      answers: validateAnswers(request, body.answers ?? {}),
      inputTokens: body.usage?.input_tokens ?? 0,
    };
  }

  return {
    id: "subq",
    model,
    capabilities: { maxQuestions: 256, maxStateTokens: 393_216 },
    decide: (request) => {
      let attempt = 0;
      const send = () => {
        options.beforeAttempt?.(attempt++);
        return once(request);
      };
      return withRetry(send, {
        attempts: options.attempts ?? 6,
        baseDelayMs: 1000,
        maxDelayMs: 60_000,
        retryDelay: (error, attempt) =>
          error instanceof DecisionError && error.retryable ? backoffDelay(attempt, 1000, 60_000) : null,
        ...(options.sleep ? { sleep: options.sleep } : {}),
      });
    },
  };
}
