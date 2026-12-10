# Decision models SubQ Snap (Subquadratic) and Jev (TypeSafe) as backends for PR triage

Research date: 2026-12-08. All API facts below were read from the vendors' live docs on this date (SubQ: `https://docs.subq.ai/llms-full.txt`; TypeSafe: `https://docs.typesafe.ai/llms.txt`, the linked `.md` pages, and `https://api.typesafe.ai/openapi.json`). Snap 1.3 was released one day before this research (2026-12-07), so its docs are very fresh and may still move.

## 1. Who makes each model, what it is, current status, and are they related?

### Takeaway
Snap is made by Subquadratic (brand "SubQ"); Jev is made by TypeSafe AI, Inc. They are separate companies, but Snap's Decisions API copies Jev's "System One" contract almost field for field (same `/v1/systemone` path, same `noul`/`choice`/`score` question types, same answer shapes), and Subquadratic markets Snap as a Jev competitor. Both are generally available, self-serve and pay-as-you-go; Snap 1.3 is not labelled preview.

### Cited Findings
- SubQ: "SubQ Snap 1.3 (`subq-snap-1.3`, available to every account) is the default Decision model and returns typed decisions with probabilities from the Decisions API." The same API key also serves SubQ Savant, a long-context text-generation LLM in preview. — [SubQ docs index](https://docs.subq.ai/llms.txt)
- The company behind SubQ is Subquadratic: the DPA is between the customer and "Subquadratic", and subq.ai pages are titled "| Subquadratic". — [SubQ DPA](https://subq.ai/data-processing-agreement); [SubQ Snap page](https://subq.ai/snap)
- Snap timeline: Snap Preview launched 2026-10-02 at `/v1/systemone`; Snap 1.1 on 2026-10-22 (public preview); Snap 1.2 on 2026-11-11; Snap 1.3 on 2026-12-07, now the default. Retired IDs (`subq-snap-1.2`, `subq-snap-1.1`, `subq-snap-preview`) are routed to Snap 1.3. — [SubQ release notes](https://docs.subq.ai/markdown/using-the-api/release-notes.md)
- SubQ docs say preview pages start with a `Status:` line; the Snap model entry has no Status line, while Savant is marked "Status: Preview". — [SubQ docs index](https://docs.subq.ai/llms.txt); [SubQ Models](https://docs.subq.ai/markdown/using-the-api/models.md)
- Aliases: `subq-snap-latest` points to the newest Snap and "moves when a new version is released"; use the versioned ID to stay on one version. — [SubQ Models](https://docs.subq.ai/markdown/using-the-api/models.md)
- TypeSafe: "Jev is TypeSafe's flagship model and the first System One model... Jev evaluates typed *questions* against a *state* and returns structured results directly. No text generation, no parsing." — [TypeSafe Introduction](https://docs.typesafe.ai/introduction.md)
- Current Jev models: `jev-1.14.0` (available since 2026-10-14) and `jev-1.13.0`; aliases `jev-latest` and `jev-preview` both point to `jev-1.14.0`, and "There is no preview build available right now." — [TypeSafe Models](https://docs.typesafe.ai/models.md); [Jev changelog](https://docs.typesafe.ai/changelog.md)
- TypeSafe AI came out of stealth on 2026-09-16 with $40M seed funding led by DCVC (secondary press). — [SiliconANGLE](https://siliconangle.com/2026-09-16/typesafe-ai-exits-stealth-with-40m-to-build-ai-for-use-by-software/); [HPCwire](https://www.hpcwire.com/aiwire/2026/09/16/typesafe-ai-emerges-from-stealth-with-40m-in-funding-with-new-model-for-composable-ai/)
- Subquadratic benchmarks Snap directly against Jev on its product page (including a benchmark it calls "JevBench"): JevBench Snap 1.3 90.48 vs Jev 1.14 87.88; LongDecisionBench "Decision LCR v1.1" Snap 1.3 76.5 vs Jev 1.14 50.5; "Enterprise-16" Snap 1.3 75.7 vs Jev 1.14 65.3; Artificial Analysis Decision Index v2.1 Snap 1.3 77 vs Jev 1.14 66 "as of December 7, 2026". These are vendor-published numbers. — [SubQ Snap page](https://subq.ai/snap)
- Secondary coverage of the Snap launch also describes it as positioned mainly against Jev and notes the performance claims rest on Subquadratic's own benchmarks. — [The New Stack (headline only readable)](https://thenewstack.io/subquadratic-snap-jev-decision-model/); [FourWeekMBA](https://fourweekmba.com/ai-subquadratic-launches-subq-snap-a-384k-token-decision-model/)
- A third provider, Telnyx, also ships a "TypeSafe-compatible" `/ai/typesafe/v1/systemone` endpoint and documents using TypeSafe's Python SDK against it with a changed `base_url`. — [Telnyx API reference](https://developers.telnyx.com/api-reference/decision-models/evaluate-decision-models-typesafe-compatible.md)

### Inferences
- No source states a corporate relationship between Subquadratic and TypeSafe; the shared contract looks like Subquadratic (and Telnyx) adopting TypeSafe's API shape as a de facto standard. That is good news for an adapter: a "System One-shaped" core interface can cover at least three providers.
- The benchmark comparisons are marketing material from the competitor; treat them as a reason to run your own evaluation on labelled PRs, not as evidence.

### Gaps
- No primary source on Subquadratic's founding, team, or funding was read (a Slashdot listing says founded 2024, US-based, but that is an aggregator).
- Could not read the body of The New Stack article (page fetch returned only the headline).

## 2. API surface: endpoints, request and response shapes, SDKs

### Takeaway
Both use `POST {base}/v1/systemone` with a JSON body of `model`, `state`, and named `questions`, and return `answers` keyed by the same names plus `usage`. TypeSafe has an official TypeScript SDK (`@typesafe-ai/sdk`, Node 22+); SubQ has no SDK and documents plain `fetch`.

### Cited Findings
- SubQ base URL `https://api.subq.ai/v1`; Decisions endpoint `POST /v1/systemone`; "has its own typed contract: noul (yes/no), choice, and score questions, with errors in a `detail` object. It is not OpenAI-compatible." — [SubQ docs index](https://docs.subq.ai/llms.txt)
- SubQ request body: required `model`, `state` ("the text, object, or array to evaluate"), `questions` ("1–256 named noul, choice, or score questions. Each uses `instructions` and type-specific `criteria`, which can contain strings, objects, or arrays"); question names up to 100 characters; optional `images` (up to 16). — [SubQ Decisions API](https://docs.subq.ai/markdown/endpoints/decisions-api.md)
- SubQ response example: `{"model":"subq-snap-1.3","answers":{"escalate":{"type":"noul","noul":0.92},"queue":{"type":"choice","choice":"nurse_line","probabilities":{...},"confidence":1},"acuity":{"type":"score","score":1.86,"legend":{"0":...},"probabilities":{"0":0,"1":0.13,"2":0.87},"confidence":0.79}},"usage":{"input_tokens":477,"output_tokens":0}}`. — [SubQ Decisions API](https://docs.subq.ai/markdown/endpoints/decisions-api.md)
- SubQ errors: `{"detail":{"error_type":"validation_error","message":"questions/queue: must have required property 'criteria'"}}`; statuses 400 (over token limit / model rejects), 401, 402 (insufficient credits), 403 (key cannot use model), 413 `request_too_large`, 422 (invalid request or limits exceeded), 429, 5xx incl. 503 and 529 `overloaded_error`. — [SubQ Decisions API](https://docs.subq.ai/markdown/endpoints/decisions-api.md)
- SubQ's TypeScript examples use global `fetch` with `Authorization: Bearer ${process.env.SUBQ_API_KEY}`; Python examples use `httpx2`. No SubQ SDK is mentioned anywhere in the docs. — [SubQ Quickstart](https://docs.subq.ai/markdown/index.md); [SubQ docs index](https://docs.subq.ai/llms.txt)
- TypeSafe OpenAPI (v0.2.0): `SystemOneRequest` requires `model`, `state` (string | object | array), `questions` (map of named `Question`, `minProperties: 1`); optional `assets`. `SystemOneResponse` requires `model` ("May differ from the alias supplied"), `answers`, `usage` (`input_tokens`, `output_tokens`). Question types `noul`, `choice`, `score`, `box`; `instructions` is optional (string | object | array | null) on every type. — [TypeSafe OpenAPI](https://api.typesafe.ai/openapi.json); [TypeSafe API page](https://docs.typesafe.ai/api/system-one.md)
- TypeSafe errors: 400 (request rule broken; `max_tokens_exceeded` when over context), 401, 413, 415 (bad `Content-Encoding`), 422 (validation; body is a FastAPI-style `detail` array of `{loc, msg, type}`), 429, 529. Request bodies may be gzip or zstd compressed. — [TypeSafe request rules and errors](https://docs.typesafe.ai/api/errors.md); [TypeSafe OpenAPI](https://api.typesafe.ai/openapi.json)
- TypeSafe JS SDK: `npm install @typesafe-ai/sdk` (Node.js 22 or newer); `client.systemOne({ state, questions })` with helpers `choice()`, `noul()`, `score()`, `box()`; "Answer types are inferred from your questions"; ships ESM, CommonJS and TypeScript declarations. — [TypeSafe JavaScript SDK](https://docs.typesafe.ai/sdk/javascript.md)
- TypeSafe JS SDK config: `apiKey` (falls back to `TYPESAFE_API_KEY`), `baseURL` (falls back to `TYPESAFE_BASE_URL`, then `https://api.typesafe.ai`), `compression` (default zstd on Node 22.15+), `defaultModel` (default `jev-latest`), `retry`, `timeout` (default 10000 ms per attempt), custom `fetch`, `defaultHeaders`. — [TypeSafeClientConfig](https://docs.typesafe.ai/sdk/javascript/api/interfaces/TypeSafeClientConfig.md)
- TypeSafe JS SDK changelog: v0.7.0 (2026-10-14) is the latest listed; it requires Node 22, stopped exporting request payload types, added images and `box`. — [JS SDK changelog](https://docs.typesafe.ai/sdk/javascript/changelog.md)
- Both list models at `GET /v1/models`. — [SubQ Models API](https://docs.subq.ai/markdown/endpoints/models-api.md); [TypeSafe list models](https://docs.typesafe.ai/api/list-models.md)

### Inferences
- Because the TypeSafe SDK's `baseURL` is configurable, it may work against SubQ's `/v1/systemone` for text-only requests. Neither SubQ nor TypeSafe documents this, and two differences could break it: the SDK zstd-compresses bodies of 1 KiB or more by default (SubQ does not document accepting compression), and SDK error classes expect TypeSafe's error body. If tried, set `compression: false` and test. A hand-written `fetch` adapter is safer for SubQ and keeps the Action dependency-free.
- A GitHub Action runs on Node 20 or 24 runners depending on `runs.using`; the TypeSafe SDK needs Node 22+, so the Action would need `node24` (verify against GitHub's current Action runtime docs, not checked here).

### Gaps
- No official SubQ SDK or OpenAPI spec was found; only the Markdown reference.
- SubQ does not document whether `instructions` is optional (TypeSafe's schema makes it optional; Telnyx's clone requires it).

## 3. Inputs and outputs: what goes in, what comes back, and calibration

### Takeaway
Both take text, a JSON object, or an array as `state`, plus images. Both return the same three answer types: Noul (a single probability of yes, no separate confidence), Choice (picked option, a probability per option, and a confidence derived from the distribution), and Score (a probability-weighted position on 2–10 ordered levels, per-level probabilities, a legend, and confidence). Both vendors claim calibrated probabilities but publish no calibration curves in the docs; both tell you to set thresholds from your own labelled data.

### Cited Findings
- SubQ question types: `noul` → "the probability of yes from `0` to `1`"; `choice` → "Which one of 2–2,500 named options", returns `choice`, "a probability for every option, and `confidence`"; `score` → "A rating on 2–10 ordered levels", returns `score` ("can fall between levels"), `probabilities`, `confidence`, `legend`. — [SubQ Make a decision](https://docs.subq.ai/markdown/using-the-api/make-a-decision.md); [SubQ Decisions API](https://docs.subq.ai/markdown/endpoints/decisions-api.md)
- SubQ criteria shapes: noul `criteria.true` / `criteria.false` (optional); choice `criteria` is an object of option name → description (description may be `null`); score `criteria` is an ordered array of level descriptions. — [SubQ Decisions API](https://docs.subq.ai/markdown/endpoints/decisions-api.md)
- SubQ images: `images: [{ "mediaType": "image/jpeg", "base64": "..." }]`; PNG, JPEG or WebP; up to 16 images, 4 MiB decoded each, 23 MiB total; no URLs. "SubQ Snap takes text and images, not files"; extract document text and send it as `state`. — [SubQ Documents and images](https://docs.subq.ai/markdown/using-the-api/documents-and-images.md)
- SubQ on calibration: Snap 1.3 has "Higher overall accuracy than Snap 1.2, and probabilities that more closely match how often a decision is right." Snap 1.2 "Choice questions now return identical decisions regardless of option ordering." — [SubQ release notes](https://docs.subq.ai/markdown/using-the-api/release-notes.md)
- SubQ guidance: "Set thresholds from your own data... Outputs can vary between requests, so route low `confidence`, a noul near `0.5`, or a costly mistake to review." — [SubQ Make a decision](https://docs.subq.ai/markdown/using-the-api/make-a-decision.md)
- TypeSafe answer schemas: `NoulAnswer.noul` = "Probability of a yes answer or a true statement, from 0 to 1"; `ChoiceAnswer` = `choice`, `confidence`, `probabilities` ("values sum to approximately 1"); `ScoreAnswer` = `score` ("the probability-weighted average of the rubric levels"), `confidence`, `legend`, `probabilities`; `BoxAnswer` = `box` edges plus nullable `confidence`. Choice criteria `maxProperties: 255`; Score criteria array `minItems: 1`, `maxItems: 10`. — [TypeSafe OpenAPI](https://api.typesafe.ai/openapi.json)
- TypeSafe images go in `assets` keyed by placeholder strings (or directly in content via the SDK), PNG/JPEG only, and require the header `TypeSafe-Danger-Zone-Images: true`; the SDK sends image requests as `multipart/form-data`. — [TypeSafe JavaScript SDK](https://docs.typesafe.ai/sdk/javascript.md); [TypeSafe OpenAPI](https://api.typesafe.ai/openapi.json)
- TypeSafe on calibration: Jev is trained with "Reinforcement learning for calibrated decisions" (RLCD); "Outcomes assigned a probability of `0.8` should occur about 80% of the time... These rates describe groups of predictions, not a guarantee about any single answer." — [TypeSafe AI primer](https://docs.typesafe.ai/introduction/machine-learning-primer.md)
- TypeSafe on confidence: "`confidence` is a statistic computed from the probability distribution"; for a Choice with fixed options it "is a transformation of the top probability", so threshold on the acted-on option's probability instead; for a Noul use the value itself, with starting thresholds 0.7 (yes) and 0.3 (no) and a separate path for the band between. — [TypeSafe Confidence](https://docs.typesafe.ai/confidence.md); [TypeSafe Noul](https://docs.typesafe.ai/primitives/noul.md)
- TypeSafe caveats: Score levels "are weak in numerical calibration" (do not interpolate magnitudes); Choice option order can bias Jev toward the first option ("reorder the options to double check"); accuracy falls with large irrelevant state; Jev cannot count reliably. — [TypeSafe Model jaggedness](https://docs.typesafe.ai/model-jaggedness.md)
- TypeSafe: "A Choice question always picks one, even when nothing fits", so pair it with a companion Noul ("does any option fit?"). — [TypeSafe Primitives](https://docs.typesafe.ai/primitives.md); [Companion Noul pattern](https://docs.typesafe.ai/patterns/companion-noul.md)
- Contrast: Telnyx's TypeSafe-compatible clone says "Scores describe relative preference, not calibrated correctness", which shows the shape alone does not imply calibration. — [Telnyx API reference](https://developers.telnyx.com/api-reference/decision-models/evaluate-decision-models-typesafe-compatible.md)

### Inferences
- "Probability a human reviewer is needed" maps directly onto a Noul on both providers. Category maps onto a set of Nouls (multi-label) or a Choice (single primary category). Risk level maps onto a three-level Score (`["low", "medium", "high"]`) or a Choice; a Score gives an ordered expected value plus per-level probabilities, which is more useful for thresholds.
- The ordering bias Jev documents and Snap claims to have fixed suggests the adapter or calling code should not depend on option order, and an evaluation harness should shuffle options when testing Jev.

### Gaps
- Neither vendor publishes reliability diagrams, expected calibration error, or per-domain calibration data in the docs read. Calibration on code-review data is unverified for both.
- SubQ does not document the formula for its `confidence`; TypeSafe does. Whether SubQ's matches TypeSafe's is unknown.

## 4. Multi-label, single choice, multiple decisions per call, ranking

### Takeaway
Neither offers a native multi-label question type. The documented pattern on both is many independent questions in one request: one Noul per label (multi-label), a Choice for exactly-one, and a Score for ordered levels. Multiple decisions per call are first-class on both: each question is evaluated independently and in parallel against the same state, and you pay for the state once.

### Cited Findings
- SubQ: "One judgment per question. Split a broad question into narrow ones... Code then combines the answers." "Ask related questions together. Questions about the same `state` go in one request, so the state is sent once." Up to 256 questions per request on Snap 1.3 (128 on retired IDs). — [SubQ Make a decision](https://docs.subq.ai/markdown/using-the-api/make-a-decision.md); [SubQ Decisions API](https://docs.subq.ai/markdown/endpoints/decisions-api.md)
- TypeSafe: "Any mix of *question* types can go in a single request. Every *question* is evaluated in parallel and in isolation against the same *state*"; "Every answer is independent. One question's answer is not hidden context for another." There is no fixed cap on question count: "Any number of questions is allowed as long as the request fits both limits." — [TypeSafe Introduction](https://docs.typesafe.ai/introduction.md); [TypeSafe Primitives](https://docs.typesafe.ai/primitives.md); [TypeSafe Models](https://docs.typesafe.ai/models.md)
- TypeSafe's official agent skill (plugin `typesafe-ai/typesafe` v0.5.7, installed locally) describes Noul as "Probability of yes; no separate confidence; use one per label when several may apply". I did not find that exact sentence on the live docs pages; the live docs show the same pattern in practice: the LLM guardrails cookbook implements multi-label screening as separate Nouls (`jailbreak`, `harmful_request`, `medical_advice`, `self_harm`, ...) in one request, each compared against thresholds in code. — [TypeSafe Agent skill page](https://docs.typesafe.ai/agent-skill.md); [Guardrails for LLMs cookbook](https://docs.typesafe.ai/cookbooks/llm_guardrails.md)
- If a later judgment depends on an earlier answer, TypeSafe says to make a second request in code, because questions in one request cannot see each other's answers. — [TypeSafe Primitives](https://docs.typesafe.ai/primitives.md)
- Batching measured by TypeSafe: 13 questions in one call cost $0.000497 and took 0.24 s; 13 separate calls cost $0.006090 and took 2.81 s ("12.2x cheaper and 11.8x faster with no change in answers"). — [Parallel questions cookbook](https://docs.typesafe.ai/cookbooks/parallel_questions.md)
- Ranking: TypeSafe's re-ranking cookbook uses "one Noul per query-candidate pair, then sorts candidates by the value"; hierarchical classification uses beam search over Choice probabilities. SubQ markets ranking "a full candidate set without shortlisting" with up to 2,500 options per Choice. — [TypeSafe Noul](https://docs.typesafe.ai/primitives/noul.md); [Re-ranking cookbook](https://docs.typesafe.ai/cookbooks/rerank_typesafe.md); [SubQ Snap page](https://subq.ai/snap)

### Inferences
- For PR triage, one request per PR can carry: `needs_human_review` (Noul), one Noul per category (`is_refactor`, `is_bug_fix`, `touches_security`, `affects_accessibility`, ...), `primary_category` (Choice, optional), and `risk` (Score with three levels). That stays well under Snap's 256-question cap and has no cap on Jev.
- Because Nouls are independent probabilities, the category set is a threshold decision in code (for example, label when `p ≥ 0.7`), which keeps the labelling policy outside the model and outside the adapter.

### Gaps
- Neither vendor documents how correlated the independent Noul answers are or whether asking many labels at once shifts individual answers (TypeSafe's parallel-questions cookbook reports "no change in answers" for its one example).

## 5. Structured-only, or can they also return text and reasoning?

### Takeaway
Both decision endpoints return only typed answers and token usage, with no text and no explanation. If the Action needs a human-readable rationale, it must come from a separate generative model; SubQ offers one (Savant) under the same key, TypeSafe does not.

### Cited Findings
- SubQ: Decisions API is for "fast, structured judgments rather than generated text"; "You pay only for input tokens; `output_tokens` is always `0`." — [SubQ Decisions API](https://docs.subq.ai/markdown/endpoints/decisions-api.md)
- SubQ Savant (`subq-savant-1.4`, preview) generates text on OpenAI-compatible Chat Completions and Responses endpoints and "always reasons before it answers"; "One API key works for both." — [SubQ Models](https://docs.subq.ai/markdown/using-the-api/models.md); [SubQ FAQ](https://docs.subq.ai/markdown/using-the-api/faq.md)
- TypeSafe: "No text generation, no parsing." Jaggedness item 9, "Generation": "Use a generative model". — [TypeSafe Introduction](https://docs.typesafe.ai/introduction.md); [TypeSafe Model jaggedness](https://docs.typesafe.ai/model-jaggedness.md)
- TypeSafe responses do report non-zero `output_tokens` (for example 43 in a Noul example), but "Output tokens are currently free of charge." — [TypeSafe Noul](https://docs.typesafe.ai/primitives/noul.md); [TypeSafe OpenAPI](https://api.typesafe.ai/openapi.json)

### Inferences
- An explanation in the PR comment can be built in code from the answers themselves ("flagged: touches_security p=0.91, risk=high p=0.78"), which keeps the Action fully structured. A generative "explain" step would be a separate, optional port in the adapter design, not part of the decision adapter.

### Gaps
- None material.

## 6. Authentication, rate limits, latency, pricing, free tier

### Takeaway
Both use a Bearer API key created in the vendor console. Snap publishes default rate limits (1,200 requests/min, 6M tokens/min, 100 concurrent) and prices text input at $0.04 per million tokens, but is free until 2026-12-13. Jev costs $0.042 per million input tokens and keeps its default rate limits in the console only. Both give output tokens away free.

### Cited Findings
- SubQ auth: "Send `Authorization: Bearer <API key>` on every request"; keys are created at console.subq.ai/api-keys; a `403` means "the API key cannot use the requested model". — [SubQ docs index](https://docs.subq.ai/llms.txt); [SubQ FAQ](https://docs.subq.ai/markdown/using-the-api/faq.md); [SubQ Decisions API](https://docs.subq.ai/markdown/endpoints/decisions-api.md)
- SubQ default limits for `subq-snap-1.3`: 1,200 requests/min; 6,000,000 tokens/min (and 6M input, 6M output); 100 concurrent requests; 6M concurrent input tokens; separate pool. Limits are per organization across keys, and "An alias such as `subq-savant-latest` does not use the separate limits of the model it points to." On `429`, "nothing is charged"; responses carry no `Retry-After` or `x-ratelimit-*` headers, so clients must back off with jitter. — [SubQ Rate limits](https://docs.subq.ai/markdown/using-the-api/rate-limits.md)
- SubQ pricing: release notes for 2026-12-07 say text input "$0.04 per 1M tokens", image input "$0.08 per 1M tokens", output free. The Models page lists Snap 1.3 pricing as "Text input (Free), Image input (Free), Output (Free)", and the Snap product page says "Snap 1.3 is free to use until December 13". Billing is prepaid credits (`402` = insufficient credits; purchased credits don't expire). — [SubQ release notes](https://docs.subq.ai/markdown/using-the-api/release-notes.md); [SubQ Models](https://docs.subq.ai/markdown/using-the-api/models.md); [SubQ Snap page](https://subq.ai/snap); [SubQ FAQ](https://docs.subq.ai/markdown/using-the-api/faq.md)
- SubQ latency: "Snap 1.3: score 77 at 136 ms per task" citing Artificial Analysis as of 2026-12-07 (vendor page). — [SubQ Snap page](https://subq.ai/snap)
- TypeSafe auth: API key from console.typesafe.ai/keys, sent as `Authorization: Bearer $TYPESAFE_API_KEY`. — [TypeSafe Quickstart](https://docs.typesafe.ai/introduction/quickstart.md); [TypeSafe Models](https://docs.typesafe.ai/models.md)
- TypeSafe rate limits: "set per organization... measured in tokens per second and requests per second"; values are only in the console; SDKs retry 429 and follow `retry-after` when present; higher limits on custom and enterprise plans. — [TypeSafe Models](https://docs.typesafe.ai/models.md)
- TypeSafe pricing: Jev 1.14 and 1.13 "\$42 / \$0.042" per billion / per million input tokens; "Output tokens are free"; self-serve pay-as-you-go; the Custom plan adds higher rate limits, zero data retention, a BAA for HIPAA, and SSO. — [TypeSafe Models](https://docs.typesafe.ai/models.md); [TypeSafe Pricing](https://typesafe.ai/pricing)
- TypeSafe latency data points: 0.24 s for a 13-question call over the GDPR Wikipedia article; "a Jev workflow takes 0.3 seconds a case" in its security-incidents evaluation. — [Parallel questions cookbook](https://docs.typesafe.ai/cookbooks/parallel_questions.md); [TypeSafe Use cases](https://docs.typesafe.ai/concepts/use-case-map.md)
- TypeSafe JS SDK default timeout is 10,000 ms per attempt. — [TypeSafeClientConfig](https://docs.typesafe.ai/sdk/javascript/api/interfaces/TypeSafeClientConfig.md)

### Inferences
- The SubQ Models page reading "Free" most likely reflects the promotion ending 2026-12-13; budget at $0.04 per million input tokens after that. At either vendor's price, a 50k-token PR costs about $0.002 per evaluation, so cost is not a design constraint.
- Because SubQ sends no `Retry-After` and TypeSafe sometimes does, the adapter's retry policy should honour the header when present and fall back to exponential backoff with jitter.

### Gaps
- Neither vendor documents key scopes, per-key permissions (beyond SubQ's model-level `403`), or key rotation procedures.
- No free tier is documented for Jev on the pages read. A third-party listing claims 100M free tokens for new SubQ users at launch; not confirmed in SubQ docs.
- TypeSafe's default numeric rate limits are not published.

## 7. Data handling: retention, training, region, compliance

### Takeaway
Neither trains on customer inputs. SubQ keeps Decisions inputs and outputs for up to 60 days unless an organization owner turns on self-serve zero data retention (needs a payment method). TypeSafe offers zero data retention only on enterprise/custom plans, and states it has a SOC 2 Type II report available through its Trust Center. SubQ's DPA only says its program is "aligned with" frameworks such as SOC 2. Both process data in the United States.

### Cited Findings
- SubQ retention: "Inputs and outputs from Chat Completions and Decisions requests are deleted within 60 days of processing. Organizations on zero data retention store nothing." Flagged content or legally required data may be kept longer. Metadata (model, token counts, timing) is always recorded, never prompts. — [SubQ Data retention](https://docs.subq.ai/markdown/using-the-api/data-retention.md)
- SubQ ZDR: enabled by an organization owner on the console Settings page; "the organization needs a payment method on file"; turning it off requires support; Decisions "Works as usual. Nothing is stored." Turning on ZDR "doesn't remove data stored before it was enabled." — [SubQ Data retention](https://docs.subq.ai/markdown/using-the-api/data-retention.md); [SubQ FAQ](https://docs.subq.ai/markdown/using-the-api/faq.md)
- SubQ training: "SubQ doesn't use customer content to train or improve its models." The DPA: "Subquadratic will not use Personal Data to train or improve its foundational models." The DPA "applies automatically, including to self-serve accounts." — [SubQ FAQ](https://docs.subq.ai/markdown/using-the-api/faq.md); [SubQ DPA](https://subq.ai/data-processing-agreement)
- SubQ compliance and region: DPA (effective 2026-10-16) says "Subquadratic's program is aligned with one or more industry-recognized frameworks (e.g., NIST CSF, CIS CSC, AICPA SOC 2, ISO 27001)"; TLS 1.2+ in transit; "Subquadratic and its Sub-processors Process Personal Data in the United States"; sub-processors listed at trust.subq.ai/subprocessors. — [SubQ DPA](https://subq.ai/data-processing-agreement)
- TypeSafe training: "Jev is not trained on customer requests or responses"; "Jev is not fine-tuned or LoRA-adapted with customer data... the same weights serve every account." Privacy policy: "We will not train or fine tune any artificial intelligence or machine learning models on your prompts or other Input." — [TypeSafe Models](https://docs.typesafe.ai/models.md); [TypeSafe Privacy Policy](https://typesafe.ai/legal/privacy-policy)
- TypeSafe compliance: enterprise page states "Soc2 Type II... Visit our Trust Center to request access to the SOC 2 Type II report" and "Zero data retention is available for enterprise customers." — [TypeSafe Enterprise](https://typesafe.ai/enterprise); [TypeSafe Legal](https://docs.typesafe.ai/legal.md)
- TypeSafe region: "The Services are hosted in the United States." DPA (last updated 2026-04-24) covers EU SCCs and UK addendum; sub-processors at trust.typesafe.ai/subprocessors. — [TypeSafe Privacy Policy](https://typesafe.ai/legal/privacy-policy); [TypeSafe DPA](https://typesafe.ai/legal/data-processing)

### Inferences
- For proprietary diffs, SubQ's self-serve ZDR is the easier path for an individual or small team; TypeSafe's ZDR requires a sales conversation. Conversely, TypeSafe's SOC 2 Type II claim is the stronger compliance signal if an organization's security review requires an attestation.
- The Action's README should tell users that the diff leaves GitHub and goes to a US-hosted third party, and point them to each provider's ZDR option.

### Gaps
- Both trust portals (trust.subq.ai, trust.typesafe.ai) are JavaScript-rendered and could not be read; SubQ's SOC 2 status and both sub-processor lists are unverified.
- TypeSafe's default retention period for API inputs on self-serve accounts was not found in the docs, DPA excerpts, or privacy policy read.
- Neither offers an EU region in the documents read.

## 8. Input size limits relevant to large PR diffs

### Takeaway
Snap accepts 384K tokens per request (state plus all questions). Jev defaults to 64k per request and 32k per question, raised to 262k with an opt-in header that TypeSafe warns can cost speed and accuracy. Both cap the HTTP body at 32 MiB. For large PRs, Snap fits far more diff without chunking.

### Cited Findings
- SubQ: "The request must fit the model's 384K-token (393,216) context window. A request over the limit, or close to it, fails with `400`." Body limit 32 MiB (`413`). Rate limiter checks an estimate first: "A large request can be refused before it runs." — [SubQ Decisions API](https://docs.subq.ai/markdown/endpoints/decisions-api.md); [SubQ Rate limits](https://docs.subq.ai/markdown/using-the-api/rate-limits.md)
- TypeSafe: "64k per-request / 32k per-question" where per-question means state plus any one question; long context via header `TypeSafe-Danger-Zone-Long-Context: true` raises both to 262k tokens at the same price, but "Jev gets slower and may become less accurate as a request gets longer." — [TypeSafe Models](https://docs.typesafe.ai/models.md)
- TypeSafe: body at most 32 MiB; at most 64 nesting levels in `state`, `instructions`, `criteria`; over-context requests return `400` `max_tokens_exceeded`. — [TypeSafe request rules and errors](https://docs.typesafe.ai/api/errors.md)
- TypeSafe jaggedness: "Accuracy falls as the state grows with content unrelated to the decision... Filter first; send only what the question needs." SubQ: "Send only what the decision needs. Trim `state` to the relevant fields." — [TypeSafe Model jaggedness](https://docs.typesafe.ai/model-jaggedness.md); [SubQ Make a decision](https://docs.subq.ai/markdown/using-the-api/make-a-decision.md)
- Telnyx describes "Jev's 32k per-decision limit" as the reason to use its long-context model. — [Telnyx API reference](https://developers.telnyx.com/api-reference/decision-models/evaluate-decision-models-typesafe-compatible.md)

### Inferences
- The adapter should expose each provider's limits (`maxRequestTokens`, `maxPerQuestionTokens`, `maxQuestions`, `maxChoiceOptions`) so the core can trim or chunk the diff before calling, rather than discovering limits via `400` errors. Neither API documents a token-counting endpoint, so the core needs a rough local estimate with headroom.
- Even with Snap's 384K window, both vendors' advice suggests sending a filtered state (PR title, description, file list, and the most relevant hunks, with lockfiles and generated files dropped) rather than the raw diff.

### Gaps
- No documented tokenizer or count-tokens endpoint for either provider.

## 9. Cookbooks and examples close to code review, triage, routing, or risk

### Takeaway
Neither vendor has a code-review or PR-triage cookbook. The closest documented examples are triage-and-escalate workflows (SubQ's nurse-triage example; TypeSafe's guardrails, tool-call safety gate, security-alert triage, and "semantic code linting" use case).

### Cited Findings
- SubQ's main worked example is triage: a Noul "escalate" gate, a Choice "queue" owner, and a Score "acuity", combined in code (`owner = queue.confidence >= 0.6 ? queue.choice : "nurse_line"; if (escalate.noul >= 0.5) owner = "nurse_line"`). — [SubQ Make a decision](https://docs.subq.ai/markdown/using-the-api/make-a-decision.md)
- SubQ's Snap page pitches agent use cases such as "pick a tool, open a file, check a result" and says 384K is "enough for the whole repo". SubQ's only cookbook is for Savant in coding agents. — [SubQ Snap page](https://subq.ai/snap); [SubQ docs index](https://docs.subq.ai/llms.txt)
- TypeSafe use-case map lists "Semantic code linting: ... Define checks for your team's coding conventions and writing guidelines. Run these checks in CI and flag violations for review", and "Triage security alerts" with a linked evaluation. — [TypeSafe Use cases](https://docs.typesafe.ai/concepts/use-case-map.md)
- TypeSafe cookbooks closest to PR triage: Guardrails for LLMs (multi-Noul screening with pass/review/block thresholds), Tool-call safety gate (run / ask a person / refuse, graded on 24 labelled cases), Classification using confidence (fall back to a broader class when confidence is low), Routing by probability (riskier actions need higher thresholds), Companion Noul, and Composite scoring (weights in code). — [Guardrails](https://docs.typesafe.ai/cookbooks/llm_guardrails.md); [Tool-call safety gate](https://docs.typesafe.ai/cookbooks/langchain_safety_gate.md); [Classification using confidence](https://docs.typesafe.ai/cookbooks/classification_using_confidence.md); [Routing by probability](https://docs.typesafe.ai/patterns/probability-routing.md); [Companion Noul](https://docs.typesafe.ai/patterns/companion-noul.md); [Composite scoring](https://docs.typesafe.ai/patterns/composite-scoring.md)

### Inferences
- The TypeSafe patterns are written for Jev but transfer unchanged to Snap because the question and answer shapes are the same.

### Gaps
- No vendor-published evaluation on code or diffs exists for either model; TypeSafe's jaggedness page notes that questions about high-level languages do better than low-level or binary code, which is the only code-specific guidance found.

## 10. Designing a provider-neutral adapter given the differences

### Takeaway
Both providers already share a common shape, so the adapter's port can be "System One-shaped": the core asks named Noul, Choice, and Score questions about a state and gets normalised answers back. The adapters translate only where the providers differ: base URL and key, model IDs, image transport, error bodies, retry hints, compression, and limits.

### Cited Findings (differences the adapter must absorb)
| Attribute | SubQ Snap 1.3 | TypeSafe Jev 1.14 | Source |
| --- | --- | --- | --- |
| Endpoint | `https://api.subq.ai/v1/systemone` | `https://api.typesafe.ai/v1/systemone` | [SubQ](https://docs.subq.ai/markdown/endpoints/decisions-api.md); [TypeSafe](https://docs.typesafe.ai/models.md) |
| Model IDs | `subq-snap-1.3`, `subq-snap-latest` | `jev-1.14.0`, `jev-latest`, `jev-preview` | [SubQ](https://docs.subq.ai/markdown/using-the-api/models.md); [TypeSafe](https://docs.typesafe.ai/models.md) |
| Question types | noul, choice, score | noul, choice, score, box | [SubQ](https://docs.subq.ai/markdown/endpoints/decisions-api.md); [TypeSafe](https://api.typesafe.ai/openapi.json) |
| Max questions | 256 | No fixed cap (context-bound) | same |
| Choice options | 2–2,500 | 1–255 | same |
| Score levels | 2–10 | 1–10 (schema) | same |
| Context | 384K per request | 64k per request / 32k per question; 262k with header | [SubQ](https://docs.subq.ai/markdown/endpoints/decisions-api.md); [TypeSafe](https://docs.typesafe.ai/models.md) |
| Images | `images: [{mediaType, base64}]`, PNG/JPEG/WebP, 16 max | `assets` placeholders + `TypeSafe-Danger-Zone-Images` header, PNG/JPEG, multipart in SDK | [SubQ](https://docs.subq.ai/markdown/endpoints/decisions-api.md); [TypeSafe](https://docs.typesafe.ai/sdk/javascript.md) |
| Error body | `detail: {error_type, message}` | 422: `detail: [{loc, msg, type}]`; 400: `detail` string or object | same |
| Retry hints | No `Retry-After` | SDK follows `retry-after` when present | [SubQ](https://docs.subq.ai/markdown/using-the-api/rate-limits.md); [TypeSafe](https://docs.typesafe.ai/models.md) |
| Compression | Not documented | gzip or zstd accepted | [TypeSafe](https://docs.typesafe.ai/api/errors.md) |
| `usage.output_tokens` | Always 0 | Non-zero, free | same |
| Option-order bias | Removed in Snap 1.2 (vendor claim) | Documented; reorder to check | [SubQ](https://docs.subq.ai/markdown/using-the-api/release-notes.md); [TypeSafe](https://docs.typesafe.ai/model-jaggedness.md) |
| Official TS SDK | None | `@typesafe-ai/sdk` v0.7.0, Node 22+ | [SubQ](https://docs.subq.ai/llms.txt); [TypeSafe](https://docs.typesafe.ai/sdk/javascript/changelog.md) |

### Inferences
- **Port shape.** `decide(request: { state: string | object; questions: Record<string, NoulQ | ChoiceQ | ScoreQ> }): Promise<{ answers: Record<string, NoulA | ChoiceA | ScoreA>; model: string; usage: { inputTokens: number } }>`. Each answer carries `probabilities` (Noul as `{ yes: p, no: 1 - p }` if a uniform view helps) and optional `confidence`. This is the lowest common denominator of the two documented contracts; Box and images stay out of the port until needed.
- **Capabilities object.** Each adapter declares `maxRequestTokens`, `maxPerQuestionTokens` (Jev only), `maxQuestions`, `maxChoiceOptions`, `scoreLevels: [min, max]`, `supportsImages`, and `orderSensitiveChoices`. The core uses these to trim the diff, split questions across requests, or shuffle options for evaluation.
- **Domain layer above the port.** The PR-triage mapping (needs-review Noul, per-category Nouls, risk Score, thresholds) belongs in the core, not the adapters, so swapping providers never changes labelling policy. Thresholds should be stored per provider and model version, because both vendors warn that probabilities shift between versions (SubQ: "Test any thresholds you rely on"; TypeSafe: pin the version ID if you tuned thresholds).
- **Pin model versions.** Use versioned IDs (`subq-snap-1.3`, `jev-1.14.0`) by default and log the response's `model` field, because `-latest` aliases move without code changes and SubQ routes retired IDs silently to the new model.
- **Normalised errors.** Map both error bodies into `{ kind: "rate_limit" | "overloaded" | "too_large" | "invalid" | "auth" | "billing" | "server", retryable, providerMessage }`. Retry `429`, `529`, `503`, and other `5xx` with exponential backoff and jitter, honouring `Retry-After` when present.
- **Non-System-One providers.** A generic LLM adapter (OpenAI, Anthropic, etc.) can implement the same port by asking for structured output, but it would not return calibrated probabilities. The port should therefore mark answers with `calibrated: boolean` or the adapter should declare `probabilitySource: "native" | "derived"`, so the core can warn when thresholds tuned on a decision model are applied to a generative one.
- **Telnyx as a third adapter.** Telnyx's TypeSafe-compatible endpoint (1–64 questions, 2–64 options, instructions required) shows a third provider would fit the same port with tighter limits, which supports the capabilities-object design.

### Gaps
- No provider documents a batch or async endpoint; one PR equals one synchronous request.
- Whether SubQ and TypeSafe produce comparable probabilities for the same question (for example, whether a 0.7 threshold means the same thing on both) is unknown and needs an evaluation on labelled PRs.
