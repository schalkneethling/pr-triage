import { backoffDelay, sleep, withRetry } from "./retry.ts";

export class HttpError extends Error {
  readonly status: number;
  readonly retryAfterMs: number | null;
  constructor(message: string, status: number, retryAfterMs: number | null) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

/** How long GitHub asks us to wait, from Retry-After or the rate-limit reset time. */
function rateLimitWait(response: Response): number | null {
  const retryAfter = response.headers.get("retry-after");
  if (retryAfter !== null) return Number(retryAfter) * 1000;
  if (response.headers.get("x-ratelimit-remaining") === "0") {
    const reset = Number(response.headers.get("x-ratelimit-reset"));
    if (Number.isFinite(reset)) return Math.max(0, reset * 1000 - Date.now()) + 1000;
  }
  return null;
}

function retryDelay(error: unknown, attempt: number): number | null {
  if (!(error instanceof HttpError)) return backoffDelay(attempt, 1000, 30_000); // network error
  if (error.retryAfterMs !== null) return error.retryAfterMs;
  if (error.status === 429 || error.status >= 500) return backoffDelay(attempt, 1000, 60_000);
  return null;
}

export interface GitHubClientOptions {
  /** REST base URL; GitHub Enterprise Server passes its own through GITHUB_API_URL. */
  apiUrl?: string;
  userAgent?: string;
  fetch?: typeof fetch;
  /** Replaces the real wait between attempts; tests pass one that returns at once. */
  sleep?: (ms: number) => Promise<void>;
}

/** How many times a GraphQL query waits for the rate limit to reset before giving up. */
const GRAPHQL_LIMIT_WAITS = 2;

export class GitHubClient {
  readonly #token: string;
  readonly #apiUrl: string;
  readonly #userAgent: string;
  readonly #fetch: typeof fetch;
  readonly #sleep: (ms: number) => Promise<void>;

  constructor(token: string, options: GitHubClientOptions = {}) {
    if (!token) throw new Error("The GitHub token is empty.");
    this.#token = token;
    this.#apiUrl = (options.apiUrl ?? "https://api.github.com").replace(/\/$/, "");
    this.#userAgent = options.userAgent ?? "pr-triage";
    this.#fetch = options.fetch ?? fetch;
    this.#sleep = options.sleep ?? sleep;
  }

  /**
   * `repeatable` says the request changes nothing, so sending it twice is
   * safe. GET requests are; a POST is only when the caller says so.
   */
  async #request(path: string, init: RequestInit & { accept: string; repeatable?: boolean }): Promise<Response> {
    const { repeatable = init.method !== "POST", ...request } = init;
    return withRetry(
      async () => {
        const response = await this.#fetch(`${this.#apiUrl}${path}`, {
          ...request,
          headers: {
            accept: request.accept,
            authorization: `Bearer ${this.#token}`,
            "x-github-api-version": "2022-11-28",
            "user-agent": this.#userAgent,
            ...(request.body ? { "content-type": "application/json" } : {}),
          },
        });
        if (response.ok) return response;
        const wait = response.status === 403 || response.status === 429 ? rateLimitWait(response) : null;
        const detail = (await response.text()).slice(0, 300);
        throw new HttpError(`GitHub ${response.status} for ${path}: ${detail}`, response.status, wait);
      },
      {
        attempts: 6,
        baseDelayMs: 1000,
        maxDelayMs: 60_000,
        sleep: this.#sleep,
        // A request that writes may have been applied before a 5xx or a dropped
        // connection, so retrying could write twice. Retry it only when GitHub
        // said "wait".
        retryDelay: repeatable ? retryDelay : (error) => (error instanceof HttpError ? error.retryAfterMs : null),
      },
    );
  }

  /**
   * Run a GraphQL query. It must only read: a failed attempt is sent again.
   * GraphQL has its own hourly budget, and GitHub reports an empty one as
   * errors in a 200 response with the usual rate-limit headers, so the query
   * waits for the reset and runs again.
   */
  async graphql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
    if (/^\s*(mutation|subscription)\b/.test(query)) throw new Error("graphql() only runs queries, because it retries them.");
    for (let waits = 0; ; waits++) {
      const response = await this.#request("/graphql", {
        method: "POST",
        repeatable: true,
        accept: "application/json",
        body: JSON.stringify({ query, variables }),
      });
      const payload = (await response.json()) as { data?: T; errors?: { message: string }[] };
      if (payload.errors?.length) {
        const wait = waits < GRAPHQL_LIMIT_WAITS ? rateLimitWait(response) : null;
        if (wait === null) throw new Error(`GraphQL: ${payload.errors.map((e) => e.message).join("; ")}`);
        console.error(`GitHub's GraphQL rate limit is used up; waiting ${Math.ceil(wait / 60_000)} min for it to reset`);
        await this.#sleep(wait);
        continue;
      }
      if (!payload.data) throw new Error("GraphQL response had no data");
      return payload.data;
    }
  }

  async getText(path: string, accept: string): Promise<string> {
    const response = await this.#request(path, { method: "GET", accept });
    return response.text();
  }

  async getJson<T>(path: string): Promise<T> {
    const response = await this.#request(path, { method: "GET", accept: "application/vnd.github+json" });
    return (await response.json()) as T;
  }

  async sendJson<T>(method: "POST" | "PATCH", path: string, body: unknown): Promise<T> {
    const response = await this.#request(path, {
      method,
      accept: "application/vnd.github+json",
      body: JSON.stringify(body),
    });
    return (await response.json()) as T;
  }
}
