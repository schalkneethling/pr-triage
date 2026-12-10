/**
 * Largest diff, in characters, sent to the decision model. Snap accepts
 * 393,216 tokens per request; at a conservative 3 characters per token this
 * leaves headroom for the title, body, facts and questions.
 */
export const DIFF_CHAR_BUDGET = 900_000;
