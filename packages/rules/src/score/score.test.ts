// The score formula, in its exact order (01 §7.1), and the winner rules
// (01 §7.3).
import { hours, minutes, seconds } from "@jetlag/time";
import * as fc from "fast-check";
import { describe, expect, test } from "vitest";
import type { CardId, CardInstance } from "../deck/state.ts";
import type { TeamId } from "../game/state.ts";
import type { Size } from "../units.ts";
import {
  type AwardId,
  type AwardSource,
  type BonusAward,
  computeRunScore,
  publicRunScore,
  resolveDuplicates,
  SCORE_TERMS,
  type ScoreInput,
} from "./score.ts";
import { rankTeams, showSeconds } from "./standings.ts";

const T0 = Temporal.Instant.from("2026-12-23T08:00:00Z");

const hand = (...defIds: string[]): CardInstance[] =>
  defIds.map((defId, i) => ({ id: `h${i + 1}` as CardId, defId }));

let awardCount = 0;
const award = (
  source: AwardSource,
  amount: Temporal.Duration,
  status: BonusAward["status"] = "awarded",
): BonusAward => ({
  id: `a-${++awardCount}` as AwardId,
  source,
  amount,
  status,
  awardedAt: T0,
});

function input(over: Partial<ScoreInput> = {}): ScoreInput {
  return {
    size: "M",
    hiderClock: hours(1),
    awards: [],
    hand: [],
    assignments: [],
    tinyHomeCasts: 0,
    computedAt: T0,
    ...over,
  };
}

const iso = (d: Temporal.Duration) => d.toString();

describe("the worked example of 01 §7.1", () => {
  // M game. H = PT2H10M, Seventh Seal cast at hider clock PT1H, hand of 6, 9,
  // a 10% card and a Duplicate, one Tiny Home, one time trap of PT12M.
  const score = computeRunScore(input({
    hiderClock: Temporal.Duration.from("PT2H10M"),
    awards: [
      award({ kind: "seventh_seal" }, hours(1)),
      award({ kind: "time_trap" }, minutes(12)),
    ],
    hand: hand("tb_4_6_10", "tb_6_9_15", "x_tb_pct_10", "duplicate"),
    tinyHomeCasts: 1,
  }));

  test("each step", () => {
    expect(iso(score.hiderClock)).toBe("PT2H10M");
    expect(iso(score.seventhSeal)).toBe("PT1H");
    expect(iso(score.base)).toBe("PT3H10M");
    expect(iso(score.handFixed)).toBe("PT15M");
    expect(iso(score.handPct)).toBe("PT19M");
    expect(iso(score.duplicate)).toBe("PT19M");
    expect(score.tinyMultiplier).toBe(1.5);
    expect(iso(score.handBonus)).toBe("PT1H19M30S");
    expect(iso(score.awards)).toBe("PT12M");
  });

  test("the total", () => {
    expect(iso(score.total)).toBe("PT4H41M30S");
    expect(score.finalizedAt).toBeNull();
    expect(score.computedAt).toEqual(T0);
  });

  test("the Duplicate copies the highest bonus, here the percentage", () => {
    expect(score.duplicateAssignments).toEqual([
      { duplicateCardId: "h4", copiesCardId: "h3" },
    ]);
  });
});

describe("formula order", () => {
  test("a percentage is of B, which includes the Seventh Seal", () => {
    const s = computeRunScore(input({
      hiderClock: hours(1),
      awards: [award({ kind: "seventh_seal" }, hours(1))],
      hand: hand("x_tb_pct_10"),
    }));
    expect(iso(s.base)).toBe("PT2H");
    expect(iso(s.handPct)).toBe("PT12M");
    expect(iso(s.total)).toBe("PT2H12M");
  });

  test("percentages leave out the fixed bonuses, awards and each other", () => {
    const s = computeRunScore(input({
      hiderClock: hours(1),
      awards: [award({ kind: "time_trap" }, minutes(30))],
      hand: hand("x_tb_pct_10", "x_tb_pct_5", "tb_12_18_30"),
    }));
    // 10% + 5% of exactly PT1H, not of anything else.
    expect(iso(s.handPct)).toBe("PT9M");
    expect(iso(s.handFixed)).toBe("PT18M");
    expect(iso(s.total)).toBe("PT1H57M");
  });

  test("Tiny Home multiplies the hand only, not the awards", () => {
    const s = computeRunScore(input({
      hiderClock: hours(1),
      awards: [award({ kind: "time_trap" }, minutes(10))],
      hand: hand("tb_6_9_15"),
      tinyHomeCasts: 2,
    }));
    // 1 + 0.5 * 2 = 2.
    expect(s.tinyMultiplier).toBe(2);
    expect(iso(s.handBonus)).toBe("PT18M");
    expect(iso(s.total)).toBe("PT1H28M");
  });

  test("fixed bonuses use the size's value", () => {
    const at = (size: Size) =>
      computeRunScore(input({ size, hand: hand("tb_8_12_20") })).handFixed;
    expect([at("S"), at("M"), at("L")].map(iso)).toEqual([
      "PT8M",
      "PT12M",
      "PT20M",
    ]);
    const x = computeRunScore(
      input({ size: "L", hand: hand("x_tb_20_36_60") }),
    );
    expect(iso(x.handFixed)).toBe("PT1H");
  });

  test("only awarded bonuses count", () => {
    const s = computeRunScore(input({
      awards: [
        award({ kind: "time_trap" }, minutes(5)),
        award({ kind: "time_trap" }, minutes(7), "pending"),
        award(
          { kind: "curse_penalty", defId: "curse_egg" },
          minutes(9),
          "revoked",
        ),
        award({ kind: "seventh_seal" }, minutes(30), "revoked"),
      ],
    }));
    expect(iso(s.awards)).toBe("PT5M");
    expect(iso(s.seventhSeal)).toBe("PT0S");
  });

  test("cards that are not time bonuses add nothing", () => {
    const s = computeRunScore(input({
      hand: hand("veto", "x_nothing", "x_discard_me", "curse_bridge_troll"),
    }));
    expect(iso(s.handBonus)).toBe("PT0S");
    expect(iso(s.total)).toBe("PT1H");
  });

  test("the total is truncated to whole seconds", () => {
    // 5% of PT1H0M1S = 180.05 s: half-up to 180 s for the hand, so the
    // fractional part is gone before the total.
    const s = computeRunScore(input({
      hiderClock: Temporal.Duration.from({ hours: 1, milliseconds: 999 }),
      hand: hand("x_tb_pct_5"),
    }));
    expect(s.total.milliseconds).toBe(0);
    expect(s.total.microseconds).toBe(0);
    expect(iso(s.total)).toBe("PT1H3M");
  });

  test("the total is balanced to hours", () => {
    const s = computeRunScore(input({ hiderClock: minutes(200) }));
    expect(s.total.hours).toBe(3);
    expect(s.total.minutes).toBe(20);
    expect(iso(s.total)).toBe("PT3H20M");
  });
});

describe("Duplicate at the end of the round (01 §7.1)", () => {
  const base = hours(1);

  test("it copies the highest bonus by default", () => {
    const s = computeRunScore(input({
      hand: hand("tb_2_3_5", "tb_6_9_15", "duplicate"),
    }));
    expect(iso(s.duplicate)).toBe("PT9M");
    expect(s.duplicateAssignments).toEqual([
      { duplicateCardId: "h3", copiesCardId: "h2" },
    ]);
  });

  test("two Duplicates may copy the same card", () => {
    const s = computeRunScore(input({
      hand: hand("tb_6_9_15", "duplicate", "duplicate"),
    }));
    expect(iso(s.duplicate)).toBe("PT18M");
    expect(s.duplicateAssignments.map((a) => a.copiesCardId)).toEqual([
      "h1",
      "h1",
    ]);
  });

  test("the hider may override each Duplicate", () => {
    const s = computeRunScore(input({
      hand: hand("tb_2_3_5", "tb_6_9_15", "duplicate", "duplicate"),
      assignments: [{
        duplicateCardId: "h3" as CardId,
        copiesCardId: "h1" as CardId,
      }],
    }));
    // h3 copies the 3, h4 keeps the default (the 9).
    expect(iso(s.duplicate)).toBe("PT12M");
    expect(s.duplicateAssignments).toEqual([
      { duplicateCardId: "h3", copiesCardId: "h1" },
      { duplicateCardId: "h4", copiesCardId: "h2" },
    ]);
  });

  test("an override that points at a missing or non-bonus card is ignored", () => {
    const s = computeRunScore(input({
      hand: hand("tb_6_9_15", "veto", "duplicate", "duplicate"),
      assignments: [
        { duplicateCardId: "h3" as CardId, copiesCardId: "h2" as CardId },
        { duplicateCardId: "h4" as CardId, copiesCardId: "h4" as CardId },
      ],
    }));
    expect(iso(s.duplicate)).toBe("PT18M");
  });

  test("Duplicates cannot copy each other, and with no bonus one is worth PT0S", () => {
    const s = computeRunScore(input({ hand: hand("duplicate", "duplicate") }));
    expect(iso(s.duplicate)).toBe("PT0S");
    expect(s.duplicateAssignments).toEqual([]);
    expect(iso(s.total)).toBe("PT1H");
  });

  test("it compares a percentage by its value on B, not by its percent", () => {
    // 5% of 4 h = 12 min beats a 9-minute card; 10% of 1 h = 6 min does not.
    const high = resolveDuplicates(
      hand("tb_6_9_15", "x_tb_pct_5", "duplicate"),
      "M",
      hours(4),
      [],
    );
    expect(high[0]).toMatchObject({ copiesCardId: "h2" });
    expect(iso(high[0]!.value)).toBe("PT12M");
    const low = resolveDuplicates(
      hand("tb_6_9_15", "x_tb_pct_10", "duplicate"),
      "M",
      base,
      [],
    );
    expect(low[0]).toMatchObject({ copiesCardId: "h1" });
  });

  test("a copied card is multiplied by Tiny Home with the rest of the hand", () => {
    const s = computeRunScore(input({
      hand: hand("tb_6_9_15", "duplicate"),
      tinyHomeCasts: 1,
    }));
    // (9 + 9) * 1.5 = 27.
    expect(iso(s.handBonus)).toBe("PT27M");
  });

  test("a tie picks the first card in the hand", () => {
    const s = computeRunScore(input({
      hand: hand("tb_6_9_15", "tb_6_9_15", "duplicate"),
    }));
    expect(s.duplicateAssignments[0]!.copiesCardId).toBe("h1");
  });
});

describe("score properties", () => {
  const bonusDefs = [
    "tb_2_3_5",
    "tb_4_6_10",
    "tb_6_9_15",
    "tb_8_12_20",
    "tb_12_18_30",
    "x_tb_pct_5",
    "x_tb_pct_10",
    "duplicate",
    "veto",
    "x_nothing",
  ];

  test("a card in hand never lowers the score", () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom(...bonusDefs), { maxLength: 8 }),
        fc.constantFrom(...bonusDefs),
        fc.integer({ min: 0, max: 6 * 3600 }),
        fc.constantFrom<Size>("S", "M", "L"),
        fc.nat(3),
        (defs, extra, secs, size, tiny) => {
          const base = input({
            size,
            hiderClock: seconds(secs),
            tinyHomeCasts: tiny,
          });
          const a = computeRunScore({ ...base, hand: hand(...defs) });
          const b = computeRunScore({ ...base, hand: hand(...defs, extra) });
          expect(
            Temporal.Duration.compare(b.total, a.total),
          ).toBeGreaterThanOrEqual(0);
          expect(
            Temporal.Duration.compare(a.total, a.base),
          ).toBeGreaterThanOrEqual(0);
        },
      ),
    );
  });

  test("the total is exactly B + hand bonus + awards, up to the truncation", () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom(...bonusDefs), { maxLength: 8 }),
        fc.integer({ min: 0, max: 6 * 3600 }),
        fc.integer({ min: 0, max: 3600 }),
        (defs, secs, awardSecs) => {
          const s = computeRunScore(input({
            hiderClock: seconds(secs),
            hand: hand(...defs),
            awards: [award({ kind: "time_trap" }, seconds(awardSecs))],
          }));
          const sum = s.base.add(s.handBonus).add(s.awards);
          expect(s.total.total({ unit: "second" })).toBe(
            sum.total({ unit: "second" }),
          );
        },
      ),
    );
  });

  test("the public part is H + S + awards, without the hand", () => {
    const awards = [
      award({ kind: "seventh_seal" }, hours(1)),
      award({ kind: "time_trap" }, minutes(12)),
    ];
    expect(iso(publicRunScore(Temporal.Duration.from("PT2H10M"), awards)))
      .toBe("PT3H22M");
  });
});

describe("winner and ties (01 §7.3)", () => {
  const [A, B, C] = ["A" as TeamId, "B" as TeamId, "C" as TeamId];
  const run = (teamId: TeamId, d: Temporal.Duration) => ({ teamId, total: d });

  test("a team's score is its best run, not the sum", () => {
    const r = rankTeams([A, B], [
      run(A, hours(2)),
      run(A, hours(1)),
      run(B, hours(1).add(minutes(50))),
      run(B, hours(1).add(minutes(50))),
    ]);
    expect(r.winners).toEqual([A]);
    expect(r.teams.map((t) => [t.teamId, t.rank])).toEqual([["A", 1], [
      "B",
      2,
    ]]);
    expect(iso(r.teams[0]!.best)).toBe("PT2H");
    expect(iso(r.teams[0]!.second)).toBe("PT1H");
  });

  test("equal bests are broken by the second-best run", () => {
    const r = rankTeams([A, B], [
      run(A, hours(2)),
      run(A, hours(1)),
      run(B, hours(2)),
      run(B, hours(1).add(seconds(1))),
    ]);
    expect(r.winners).toEqual([B]);
  });

  test("equal to the second in both runs shares the win", () => {
    const r = rankTeams([A, B, C], [
      run(A, hours(2)),
      run(A, hours(1)),
      run(B, hours(2)),
      run(B, hours(1)),
      run(C, hours(1)),
      run(C, hours(1)),
    ]);
    expect(r.winners).toEqual([A, B]);
    expect(r.teams.map((t) => t.rank)).toEqual([1, 1, 3]);
  });

  test("with one run each, equal totals share the win", () => {
    const r = rankTeams([A, B], [run(A, hours(2)), run(B, hours(2))]);
    expect(r.winners).toEqual([A, B]);
  });

  test("a difference of one second decides", () => {
    const r = rankTeams([A, B], [
      run(A, hours(2)),
      run(B, hours(2).add(seconds(1))),
    ]);
    expect(r.winners).toEqual([B]);
  });

  test("a team that never hid scores PT0S and ranks last", () => {
    const r = rankTeams([A, B], [run(A, minutes(5))]);
    expect(r.winners).toEqual([A]);
    expect(iso(r.teams[1]!.best)).toBe("PT0S");
  });

  test("seconds are shown when the top two are less than a minute apart", () => {
    const close = rankTeams([A, B], [
      run(A, hours(2)),
      run(B, hours(2).add(seconds(59))),
    ]);
    expect(showSeconds(close)).toBe(true);
    const far = rankTeams([A, B], [
      run(A, hours(2)),
      run(B, hours(2).add(minutes(1))),
    ]);
    expect(showSeconds(far)).toBe(false);
  });
});

describe("the term list", () => {
  const score = computeRunScore(input());

  test("every term is a field of the score, in the order of the formula", () => {
    const fields = Object.keys(score);
    const terms = SCORE_TERMS.map((t) => t.term);
    for (const term of terms) expect(fields).toContain(term);
    expect(terms).toEqual([
      "hiderClock",
      "seventhSeal",
      "base",
      "handFixed",
      "handPct",
      "duplicate",
      "tinyMultiplier",
      "handBonus",
      "awards",
      "total",
    ]);
    // The score fields that are not terms.
    expect(fields.filter((f) => !terms.includes(f as never)).sort()).toEqual([
      "computedAt",
      "duplicateAssignments",
      "finalizedAt",
    ]);
  });

  test("the total is the last term and the symbols are H, S, B, A", () => {
    expect(SCORE_TERMS.at(-1)?.term).toBe("total");
    expect(SCORE_TERMS.flatMap((t) => t.symbol ?? [])).toEqual([
      "H",
      "S",
      "B",
      "A",
    ]);
  });
});
