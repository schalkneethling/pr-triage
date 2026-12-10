import { describe, expect, it } from "vitest";
import { emptyJudgment, mergeObservation, summarise, type Observation, type ObservationLog } from "../src/observe/log.ts";

function observation(number: number, overrides: Partial<Observation> = {}): Observation {
  return {
    url: `https://github.com/o/r/pull/${number}`,
    repo: "o/r",
    number,
    title: "t",
    commentUrl: "c",
    assessedAt: `2026-12-${String(10 + number).padStart(2, "0")}T00:00:00Z`,
    headSha: "sha1",
    version: "0.1.0",
    model: "subq-snap-1.3",
    promptVersion: "v2",
    policyVersion: "1",
    assessments: 1,
    first: { headSha: "sha1", assessedAt: "2026-12-10T00:00:00Z", reviewNeeded: false, reviewProbability: 0.25, reviewedBefore: false },
    verdict: { humanSignoff: true, signoffReasons: ["dependencies:package.json"], reviewNeeded: false, reviewProbability: 0.25, risk: "medium", categories: [], modelError: null },
    reactions: { up: 0, down: 0 },
    outcome: { state: "open", reviews: 0, changesRequested: false, commitsAfterAssessment: 0 },
    judgment: emptyJudgment(),
    ...overrides,
  };
}

const judged = (o: Observation, j: Partial<Observation["judgment"]>): Observation => ({
  ...o,
  judgment: { ...emptyJudgment(), judgedAt: "2026-12-20T00:00:00Z", judgedHeadSha: o.headSha, ...j },
});

describe("mergeObservation", () => {
  it("refreshes collected fields and keeps the judgment", () => {
    const start: ObservationLog = { repos: ["o/r"], observations: [judged(observation(1), { signoff: "right" })] };
    const { judgment, ...collected } = observation(1, { title: "renamed", reactions: { up: 1, down: 0 } });
    void judgment;
    const log = mergeObservation(start, collected);
    expect(log.observations).toHaveLength(1);
    expect(log.observations[0]).toMatchObject({ title: "renamed", reactions: { up: 1 }, judgment: { signoff: "right" } });
  });
});

describe("summarise", () => {
  it("judges review needed against the first verdict, not the latest", () => {
    const o = judged(observation(1), { review: "wrong" });
    const firstSaidLikely = { ...o, first: { ...o.first, reviewNeeded: true } };
    const s = summarise({ repos: [], observations: [firstSaidLikely] });
    expect(s.verdicts.find((v) => v.verdict === "review needed" && v.direction === "false alarm")!.count).toBe(1);
  });

  it("warns when the batch mixes policies, but not for a tooling release", () => {
    const tooling = summarise({ repos: [], observations: [observation(1), { ...observation(2), version: "0.2.0" }] });
    expect(tooling.versions).toHaveLength(1);
    const policy = summarise({ repos: [], observations: [observation(1), { ...observation(2), policyVersion: "2" }] });
    expect(policy.versions).toHaveLength(2);
  });

  it("counts only judged PRs and flags stale judgments", () => {
    const stale = { ...judged(observation(1), { signoff: "right" }), headSha: "sha2" };
    const s = summarise({ repos: [], observations: [stale, observation(2)] });
    expect(s.judged).toBe(1);
    expect(s.stale).toEqual(["https://github.com/o/r/pull/1"]);
    expect(s.ready).toBe(false);
  });

  it("triggers a rule change at two misfires, counted once per PR", () => {
    const observations = [
      judged(observation(1), { wrongReasons: ["dependencies", "dependencies:package.json"] }),
      judged(observation(2), { wrongReasons: ["dependencies"] }),
      judged(observation(3), { wrongReasons: ["critical-path"] }),
    ];
    expect(summarise({ repos: [], observations }).misfires).toEqual([
      { code: "dependencies", count: 2, triggered: true },
      { code: "critical-path", count: 1, triggered: false },
    ]);
  });

  it("splits wrong verdicts into false alarms and misses, triggering at three", () => {
    const observations = [1, 2, 3].map((n) => judged(observation(n), { signoff: "wrong", review: "wrong" }));
    const s = summarise({ repos: [], observations });
    expect(s.verdicts).toEqual([
      { verdict: "human sign-off", direction: "false alarm", count: 3, triggered: true },
      { verdict: "human sign-off", direction: "miss", count: 0, triggered: false },
      { verdict: "review needed", direction: "false alarm", count: 0, triggered: false },
      { verdict: "review needed", direction: "miss", count: 3, triggered: true },
    ]);
  });
});
