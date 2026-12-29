import { IntentRejectedError, type OutboxRecord } from "@jetlag/client";
import { expect, test } from "vitest";
import { actionStatusOf, curseRefusal, ruleOf } from "./curse-desk.ts";

const record = (
  type: string,
  subject: string,
  status: OutboxRecord["status"],
  rule?: string,
) =>
  ({
    requestId: `${type}-${subject}-${status}`,
    type,
    subject,
    status,
    ...(rule === undefined
      ? {}
      : { problem: { code: "game.rule_violation", params: { rule } } }),
  }) as unknown as OutboxRecord;

test("what is on its way for a curse is read from its own records", () => {
  const records = [
    record("ClaimCurseClear", "c1", "queued"),
    record("ClaimCurseClear", "c2", "queued"),
    record("AskQuestion", "c1", "queued"),
  ];
  expect(actionStatusOf(records, "c1")).toEqual({
    pending: ["ClaimCurseClear"],
    refused: undefined,
  });
  expect(actionStatusOf(records, "none").pending).toEqual([]);
});

test("a refused action says why, in the rules' own words", () => {
  const status = actionStatusOf(
    [record(
      "ClaimCurseClear",
      "c1",
      "rejected",
      "error.curse_cooldown_active",
    )],
    "c1",
  );
  expect(status.pending).toEqual([]);
  expect(status.refused).toMatchObject({ key: "game.curse.refused.cooldown" });
  const dwell = actionStatusOf(
    [record(
      "ClaimCurseClear",
      "c1",
      "rejected",
      "error.curse_evidence_required",
    )],
    "c1",
  );
  expect(dwell.refused).toMatchObject({ key: "game.curse.refused.evidence" });
});

test("a refusal of a cast names the rule and the condition", () => {
  const error = new IntentRejectedError({
    code: "game.rule_violation",
    params: {
      rule: "error.curse_condition_failed",
      condition: "seekers_far_from_hider",
    },
  } as never);
  expect(ruleOf(error)).toEqual({
    rule: "error.curse_condition_failed",
    condition: "seekers_far_from_hider",
  });
  expect(ruleOf(new Error("no"))).toEqual({ rule: "unknown" });
});

test("every refusal of the cast rules has words, and the rest get the plain ones", () => {
  for (
    const rule of [
      "error.curse_lock_held",
      "error.curse_condition_failed",
      "error.curse_condition_assertion_required",
      "error.curse_condition_input_missing",
      "error.hider_location_required",
      "error.curse_not_in_end_game",
      "error.curse_min_seekers",
      "error.curse_cast_in_progress",
      "error.curse_cost_not_started",
      "error.curse_discard_required",
      "error.curse_evidence_required",
      "error.curse_record_missing",
      "error.curse_country_required",
      "error.curse_ban_count",
      "error.curse_home_address_required",
    ]
  ) {
    expect(curseRefusal(rule).key, rule).not.toBe("game.cast.refused.generic");
  }
  expect(curseRefusal("error.something_new").key).toBe(
    "game.cast.refused.generic",
  );
});
