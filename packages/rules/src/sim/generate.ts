// Random intents for the simulator. Each generator looks at the state and
// builds a well-formed intent for one actor. Most are legal when built; some
// are not on purpose (stale fixes, wrong side, system-only intents from a
// member), because a rejection must leave the game untouched.
import { minutes, seconds } from "@jetlag/time";
import { cardDef } from "../catalog/all-cards.ts";
import type { CardDef } from "../catalog/card-schema.ts";
import type { CurseInstance } from "../curses/state.ts";
import {
  getQuestion,
  type QuestionCategory,
  questionsForSize,
} from "../catalog/questions.ts";
import { defaultMapping } from "../curses/restrictions.ts";
import type { CardId, CardInstance } from "../deck/state.ts";
import {
  activePlayers,
  clockStateOf,
  type MembershipId,
  type RosterMember,
  sideOf,
} from "../game/state.ts";
import { handOverflow } from "../deck/state.ts";
import { openQuestion } from "../questions/rules.ts";
import type { GeoFix, QuestionAnswer } from "../questions/state.ts";
import {
  activeRun,
  currentRun,
  currentZone,
  type GeoPoint,
  type PlayIntent,
  type PlayState,
  type RunRecord,
  stationObligation,
} from "../run/state.ts";
import type { Length } from "../units.ts";
import type { SimRandom } from "./random.ts";
import { STATION_IDS, stationPort, type World } from "./world.ts";

export interface Pick {
  intent: PlayIntent;
  actor: MembershipId | "system";
  /** The intent must be rejected (it breaks a rule on purpose). */
  mustReject?: boolean;
}

interface Gx {
  w: World;
  r: SimRandom;
  state: PlayState;
  now: Temporal.Instant;
  run: RunRecord | undefined;
  players: RosterMember[];
  hiders: RosterMember[];
  seekers: RosterMember[];
  /** Steps taken in this run, to push games toward the end. */
  pressure: number;
}

const mk = (
  w: World,
  type: PlayIntent["type"],
  payload: unknown = {},
): PlayIntent =>
  ({ type, payload, intentId: w.nextIntentId() }) as unknown as PlayIntent;

const m = (member: RosterMember) => member.id;

/** Where the hider really is: near the station of the zone, a unique spot. */
export function hiderPoint(w: World, run: RunRecord): GeoPoint {
  const zone = currentZone(run);
  const id = zone?.stationId ?? run.station ?? STATION_IDS[0]!;
  const c = stationPort.center(id)!;
  const k = (w.seed * 31 + run.index * 7 + STATION_IDS.indexOf(id)) % 997;
  return { lat: c.lat + (k + 1) * 1e-6 * 3, lon: c.lon + (k + 3) * 1e-6 * 2 };
}

export const hiderPointKey = (p: GeoPoint) => `${p.lat}`;

function fix(at: Temporal.Instant, p: GeoPoint, accuracyM = 6): GeoFix {
  return { ...p, accuracyM, fixAt: at };
}

function hiderFix(g: Gx, stale = false): GeoFix {
  const at = stale ? g.now.subtract(minutes(5)) : g.now;
  return fix(at, hiderPoint(g.w, g.run!), 5 + g.r.int(20));
}

function seekerPoint(g: Gx): GeoPoint {
  const base = hiderPoint(g.w, g.run!);
  return {
    lat: base.lat + (g.r.next() - 0.5) * 0.02,
    lon: base.lon + (g.r.next() - 0.5) * 0.02,
  };
}

function metersEast(p: GeoPoint, meters: number): GeoPoint {
  return { lat: p.lat, lon: p.lon + meters / 76_000 };
}

const length = (g: Gx): Length =>
  g.state.settings.units === "metric"
    ? { value: g.r.range(1, 20), unit: "km" }
    : { value: g.r.range(1, 10), unit: "mi" };

function hand(g: Gx): readonly CardInstance[] {
  return g.run?.deck.hand ?? [];
}

const handOf = (g: Gx, pred: (d: CardDef) => boolean): CardInstance[] =>
  hand(g).filter((c) => {
    const d = cardDef(c.defId);
    return d !== undefined && pred(d);
  });

const pickOne = <T>(g: Gx, xs: readonly T[]): T | undefined =>
  xs.length === 0 ? undefined : g.r.pick(xs);

function otherIds(g: Gx, card: CardInstance, n: number): CardId[] {
  return g.r.sample(hand(g).filter((c) => c.id !== card.id), n).map((c) =>
    c.id
  );
}

// ---------------------------------------------------------------------------
// Curse payloads

/**
 * The cast of `card`. A Duplicate (`spent`) casts a copy: it is the card the
 * cast spends, and neither it nor the copied curse pays for the cost.
 */
function castPayload(
  g: Gx,
  card: CardInstance,
  spent: CardInstance = card,
): Record<string, unknown> {
  const def = cardDef(card.defId)!;
  const p: Record<string, unknown> = { cardId: spent.id };
  const casting = g.run!.curses.casting;
  if (casting !== null && casting.cardId === spent.id) {
    p["castId"] = casting.castId;
  }
  const others = hand(g).filter((c) => c.id !== card.id && c.id !== spent.id);
  const assertions: string[] = [];
  for (const cost of def.costs) {
    switch (cost.type) {
      case "discard_any":
        p["discard"] = {
          cardIds: g.r.sample(others, cost.count).map((c) => c.id),
        };
        break;
      case "discard_kind": {
        const ok = others.filter((c) => {
          const d = cardDef(c.defId);
          return d !== undefined &&
            (cost.kind === "curse"
              ? d.kind === "curse"
              : cost.kind === "powerup"
              ? d.countsAsPowerupForCosts
              : d.kind === "time_bonus" || d.kind === "time_bonus_pct");
        });
        p["discard"] = { cardIds: g.r.sample(ok, cost.count).map((c) => c.id) };
        break;
      }
      case "discard_def": {
        const ok = others.filter((c) => cost.defIds.includes(c.defId));
        p["discard"] = { cardIds: g.r.sample(ok, cost.count).map((c) => c.id) };
        break;
      }
      case "discard_time_minutes": {
        const bonus = others.filter((c) =>
          cardDef(c.defId)?.kind === "time_bonus"
        );
        const picked: CardId[] = [];
        let have = 0;
        const need = cost.atLeast[g.state.settings.size].total("minute");
        for (const c of g.r.shuffle(bonus)) {
          if (have >= need) break;
          const v = cardDef(c.defId)!.value as Record<
            string,
            Temporal.Duration
          >;
          have += v[g.state.settings.size]!.total("minute");
          picked.push(c.id);
        }
        p["discard"] = { cardIds: picked };
        break;
      }
      case "condition":
        assertions.push(cost.id);
        break;
      case "physical":
        p["evidence"] = cost.evidence.map((kind) => ({ kind, ref: "m1" }));
        if (cost.record !== undefined) {
          p["record"] = ["count", "duration", "distance", "percent", "century"]
              .includes(cost.record)
            ? g.r.range(1, 5)
            : "x";
        }
        if (cost.canFail === true && g.r.chance(0.2)) p["costFailed"] = true;
        break;
      case "dice":
        if (g.r.chance(0.3)) p["diceRoll"] = g.r.range(1, cost.sides);
        break;
      case "share_home_address":
        p["homeAddress"] = `${g.w.seed} Sim Street, Zurich`;
        break;
      default:
        break;
    }
  }
  if (assertions.length > 0) p["assertions"] = assertions;
  const params: Record<string, unknown> = {};
  if (def.id === "curse_distant_cuisine") params["country"] = "CH";
  if (def.id === "curse_drained_brain") {
    const byCat = new Map<QuestionCategory, string>();
    for (const q of g.r.shuffle(questionsForSize(g.state.settings.size))) {
      if (!byCat.has(q.category)) byCat.set(q.category, q.id);
    }
    params["banned"] = [...byCat.values()].slice(0, 3);
  }
  if (def.effects.some((e) => e.type === "secret_question_trap")) {
    // Gilded Inquiry: a question of this size, now and then a bad id.
    p["secret"] = g.r.chance(0.05)
      ? "no.such.question"
      : g.r.pick(questionsForSize(g.state.settings.size)).id;
  }
  if (def.effects.some((e) => e.type === "role_assignment")) {
    // Passenger Princess: one seeker.
    params["member"] = pickOne(g, g.seekers)?.id;
  }
  // A public pin the hider names. Never the hider's own position.
  params["destination"] = { lat: 47.4 + g.r.next() * 0.01, lon: 8.4 };
  params["pattern"] = g.r.range(1, 3);
  p["params"] = params;
  return p;
}

// ---------------------------------------------------------------------------
// The menu

type Maker = (g: Gx) => Pick | null;
type Entry = readonly [string, number, Maker];

/** The question is in the window of a Trickster that has not lied yet. */
function trickster(g: Gx, questionId: string | undefined): boolean {
  if (questionId === undefined) return false;
  return liveCurses(g).some((c) =>
    c.special?.kind === "lie_allowance" && !c.special.used &&
    c.special.covered.includes(questionId)
  ) && g.r.chance(0.5);
}

/** Expansion curses with rules and privacy of their own. */
const KEEN_CASTS: ReadonlySet<string> = new Set([
  "x_curse_tiny_home",
  "x_curse_prosperous_home",
  "x_curse_seventh_seal",
  "x_curse_sniper",
  "x_curse_soothsayer",
  "x_curse_trickster",
  "x_curse_gilded_inquiry",
  "x_curse_void",
  "x_curse_chasm",
  "x_curse_long_shot",
  "x_curse_post_office",
  "x_curse_prophet",
  "x_curse_five_minute_king",
  "x_curse_divine_blessing",
]);

const hiderActor = (g: Gx) => pickOne(g, g.hiders);
const seekerActor = (g: Gx) => pickOne(g, g.seekers);
const anyPlayer = (g: Gx) => pickOne(g, g.players);

function self(
  g: Gx,
  who: RosterMember | undefined,
  type: PlayIntent["type"],
  payload: unknown = {},
): Pick | null {
  return who === undefined
    ? null
    : { intent: mk(g.w, type, payload), actor: m(who) };
}

function sys(g: Gx, type: PlayIntent["type"], payload: unknown = {}): Pick {
  return { intent: mk(g.w, type, payload), actor: "system" };
}

function liveCurses(g: Gx) {
  return (g.run?.curses.instances ?? []).filter((c) => c.status === "active");
}

const LIFECYCLE: ReadonlySet<string> = new Set([
  "Pause",
  "ApproveResume",
  "ForceResume",
  "ConfirmBackAtPosition",
  "EndGameDay",
  "ConfirmGameDayStart",
  "HostStartGameDay",
  "LeaveGame",
  "AbandonGame",
  "OutageGrace",
  "StartGame",
]);

function build(g: Gx): Entry[] {
  const { state, run } = g;
  const game = state.game;
  const phase = run?.phase;
  const seeking = phase === "seeking";
  const clock = clockStateOf(game);
  const paused = clock === "paused";
  const resting = clock === "resting";
  // Late in a run the claim gets likelier, so every game ends.
  const claim = 0.06 + Math.max(0, g.pressure - 160) * 0.03;

  const entries: Entry[] = [];
  const stopped = clock !== "active";
  const add = (name: string, weight: number, make: Maker) =>
    entries.push([
      name,
      LIFECYCLE.has(name) || !stopped ? weight : weight * 0.04,
      make,
    ]);

  // --- game lifecycle
  add(
    "Pause",
    clock === "active" ? 0.5 : 0,
    (g) =>
      self(g, anyPlayer(g), "Pause", {
        reason: g.r.pick(["safety", "comfort", "technical", "other"] as const),
      }),
  );
  add(
    "ApproveResume",
    paused ? 8 : 0.1,
    (g) => self(g, anyPlayer(g), "ApproveResume"),
  );
  add(
    "ForceResume",
    paused ? 1 : 0.05,
    (g) =>
      self(g, g.players.find((p) => p.isHost), "ForceResume", {
        confirmed: true,
      }),
  );
  add(
    "ConfirmBackAtPosition",
    paused || resting ? 1 : 0.05,
    (g) => self(g, anyPlayer(g), "ConfirmBackAtPosition"),
  );
  add(
    "EndGameDay",
    clock === "active" ? 0.15 : 0.02,
    (g) => self(g, g.players.find((p) => p.isHost), "EndGameDay"),
  );
  add(
    "ConfirmGameDayStart",
    resting ? 5 : 0.05,
    (g) => self(g, anyPlayer(g), "ConfirmGameDayStart"),
  );
  add(
    "HostStartGameDay",
    resting ? 2 : 0.05,
    (g) =>
      self(g, g.players.find((p) => p.isHost), "HostStartGameDay", {
        confirmed: true,
      }),
  );
  add("LeaveGame", 0.05, (g) => {
    const who = anyPlayer(g);
    if (who === undefined || who.isHost) return null;
    const mates = g.players.filter((p) => p.teamId === who.teamId);
    return mates.length < 2 ? null : self(g, who, "LeaveGame");
  });
  add(
    "AbandonGame",
    0.01,
    (g) => self(g, g.players.find((p) => p.isHost), "AbandonGame"),
  );

  // --- run lifecycle
  add(
    "StartHidingPeriod",
    phase === "planning" ? 6 : 0.1,
    (g) => self(g, hiderActor(g), "StartHidingPeriod"),
  );
  add(
    "DeclareStation",
    phase === "hiding_period" ||
      (run !== undefined && (stationObligation(run) || run.move !== null))
      ? 4
      : 0.1,
    (g) => {
      const id = g.r.pick(STATION_IDS);
      const c = stationPort.center(id)!;
      const near = g.r.chance(0.7);
      return self(g, hiderActor(g), "DeclareStation", {
        stationId: id,
        anchorFix: g.r.chance(0.2)
          ? null
          : near
          ? c
          : metersEast(c, g.r.range(100, 500)),
      });
    },
  );
  add(
    "SetLocationAnchor",
    0.5,
    (g) =>
      self(g, hiderActor(g), "SetLocationAnchor", {
        membershipId: pickOne(g, g.hiders)?.id,
      }),
  );
  add("DeclareEndGame", seeking ? 0.6 : 0, (g) => {
    const run = g.run!;
    return self(g, hiderActor(g), "DeclareEndGame", {
      hidingSpot: g.r.chance(0.8) ? hiderPoint(g.w, run) : null,
    });
  });
  add("CorrectHidingSpot", run?.endGame !== null && seeking ? 1 : 0, (g) => {
    const p = hiderPoint(g.w, g.run!);
    return self(g, hiderActor(g), "CorrectHidingSpot", {
      spot: metersEast(p, g.r.range(0, 40)),
      publiclyAccessible: g.r.chance(0.9),
    });
  });
  add("DetectEndGame", seeking ? 0.6 : 0, (g) =>
    sys(g, "DetectEndGame", {
      seekerId: pickOne(g, g.seekers)?.id,
      offTransitFor: seconds(g.r.range(10, 120)),
      hidingSpot: hiderPoint(g.w, g.run!),
    }));
  add(
    "ClaimFound",
    seeking ? claim : 0,
    (g) =>
      self(g, g.r.chance(0.8) ? seekerActor(g) : hiderActor(g), "ClaimFound"),
  );
  add("ConfirmFound", phase === "found_pending" ? 8 : 0, (g) => {
    const side = run!.claim!.claimantSide;
    const other = g.players.filter((p) => sideOf(g.state.game, p) !== side);
    return self(g, pickOne(g, other), "ConfirmFound");
  });
  add("DisputeFound", phase === "found_pending" ? 1 : 0, (g) => {
    const side = run!.claim!.claimantSide;
    const other = g.players.filter((p) => sideOf(g.state.game, p) !== side);
    return self(g, pickOne(g, other), "DisputeFound");
  });
  add(
    "AbortRun",
    0.02,
    (g) => self(g, g.players.find((p) => p.isHost), "AbortRun"),
  );
  add("OutageGrace", 0.4, (g) =>
    sys(g, "OutageGrace", {
      from: g.now.subtract(minutes(g.r.range(1, 8))),
      to: g.now,
    }));
  add("ScoreRun", phase === "settlement" ? 8 : 0.05, (g) => sys(g, "ScoreRun"));

  // --- questions
  const open = run === undefined ? undefined : openQuestion(run);
  add(
    "StartThermometer",
    seeking && run!.thermometer === null ? 1.5 : 0,
    (g) => {
      const defs = questionsForSize(g.state.settings.size).filter((q) =>
        q.category === "thermometer"
      );
      const def = pickOne(g, defs);
      if (def === undefined) return null;
      return self(g, seekerActor(g), "StartThermometer", {
        catalogId: def.id,
        startFix: fix(g.now, seekerPoint(g)),
        manualPin: g.r.chance(0.1),
      });
    },
  );
  add(
    "CancelThermometer",
    run?.thermometer ? 0.5 : 0,
    (g) => self(g, seekerActor(g), "CancelThermometer"),
  );
  add(
    "AskQuestion",
    seeking && open === undefined && run?.randomizePending === null ? 10 : 0.3,
    (g) => {
      const run = g.run!;
      const size = g.state.settings.size;
      let def;
      let askFix: GeoFix = fix(g.now, seekerPoint(g), 6);
      if (run.thermometer !== null && g.r.chance(0.8)) {
        def = getQuestion(run.thermometer.catalogId);
        const start = run.thermometer.startFix;
        const param = def.param;
        const meters = param !== undefined && "metric" in param
          ? (param.metric.unit === "km"
            ? param.metric.value * 1000
            : param.metric.value)
          : 1000;
        askFix = fix(
          g.now,
          metersEast(start, meters * g.r.pick([0.5, 1.1, 1.5])),
        );
      } else {
        const defs = questionsForSize(size).filter((q) =>
          q.category !== "thermometer"
        );
        def = g.r.pick(defs);
        // The secret of a Gilded Inquiry and the guess of a Soothsayer are
        // asked now and then, or neither would ever come to pass.
        const aimed = liveCurses(g).flatMap((c) =>
          c.special?.kind === "secret_trap" && c.special.removed === null &&
            c.special.secret !== null
            ? [c.special.secret]
            : c.special?.kind === "prediction" && c.special.predicted !== null
            ? [c.special.predicted]
            : []
        ).filter((id) => defs.some((d) => d.id === id));
        if (aimed.length > 0 && g.r.chance(0.4)) {
          def = getQuestion(g.r.pick(aimed));
        }
      }
      const extra: Record<string, unknown> = {};
      if (def.id === "radar.choose") extra["customRadius"] = length(g);
      if (
        def.preconditions.some((c) => c.kind === "seekers_on_moving_transit")
      ) {
        extra["routePattern"] = g.r.chance(0.7) ? "route-1" : undefined;
        if (g.r.chance(0.5)) extra["transitOverride"] = true;
      }
      return self(g, seekerActor(g), "AskQuestion", {
        catalogId: def.id,
        askFix: g.r.chance(0.05)
          ? { ...askFix, fixAt: g.now.subtract(minutes(5)) }
          : askFix,
        manualPin: g.r.chance(0.08),
        hiderFix: g.r.chance(0.9) ? hiderFix(g) : null,
        ...extra,
      });
    },
  );
  add("SendAnswer", open !== undefined ? 8 : 0.2, (g) => {
    const q = openQuestion(g.run!);
    const id = q?.id ?? ("none" as never);
    const def = q === undefined ? undefined : getQuestion(q.catalogId);
    const who = hiderActor(g);
    if (def?.answerSource === "human") {
      const answer: QuestionAnswer = g.r.chance(0.9)
        ? { kind: "photo", mediaIds: ["m1" as never] }
        : { kind: "cannot_answer", reason: "subject_not_in_zone" };
      return self(g, who, "SendAnswer", {
        questionId: id,
        how: "human",
        answer,
      });
    }
    // Trickster: any answer of the category, once, and now and then without
    // a window (rejected).
    const lie = trickster(g, q?.id);
    if (def !== undefined && (lie || g.r.chance(0.02))) {
      const kinds = def.answerKinds.filter((k) =>
        k !== "cannot_answer" && k !== "photo"
      );
      if (kinds.length > 0 && (def.answerSource === "computed" || lie)) {
        return self(g, who, "SendAnswer", {
          questionId: id,
          how: "override",
          answer: { kind: g.r.pick(kinds) },
          answerFix: g.r.chance(0.7) ? hiderFix(g) : null,
        });
      }
    }
    const roll = g.r.next();
    if (roll < 0.85) {
      return self(g, who, "SendAnswer", {
        questionId: id,
        how: "computed",
        answerFix: hiderFix(g, g.r.chance(0.05)),
      });
    }
    const simple = (def?.answerKinds ?? []).filter((k) =>
      k === "yes" || k === "no" || k === "closer" || k === "further" ||
      k === "hotter" || k === "colder"
    );
    const kind = simple.length === 0 ? "yes" : g.r.pick(simple);
    return self(g, who, "SendAnswer", {
      questionId: id,
      how: "asserted",
      answer: { kind },
      serverAnchorFix: g.r.chance(0.5) ? null : hiderFix(g, true),
    });
  });
  add(
    "RefreshComputation",
    open !== undefined ? 1 : 0,
    (g) =>
      self(
        g,
        g.r.chance(0.7) ? hiderActor(g) : undefined,
        "RefreshComputation",
        {
          questionId: openQuestion(g.run!)?.id,
          hiderFix: hiderFix(g),
        },
      ) ?? sys(g, "RefreshComputation", {
        questionId: openQuestion(g.run!)?.id,
        hiderFix: hiderFix(g),
      }),
  );
  add("CheckAssertedAnswer", seeking ? 0.6 : 0, (g) => {
    const q = [...g.run!.questions].reverse().find((x) =>
      x.answer?.publicProvenance === "asserted_location_unavailable"
    );
    if (q === undefined) return null;
    return sys(g, "CheckAssertedAnswer", {
      questionId: q.id,
      hiderFix: hiderFix(g),
    });
  });

  // --- deck
  add("ResolveDrawOffer", run?.deck.offer ? 9 : 0, (g) => {
    const o = g.run!.deck.offer!;
    const keepN = Math.min(o.keep, o.revealed.length);
    const ids = g.r.sample(o.revealed, keepN).map((c) => c.id);
    return self(g, hiderActor(g), "ResolveDrawOffer", {
      offerId: o.id,
      keep: ids,
    });
  });
  add(
    "DiscardCards",
    hand(g).length > 0 ? (handOverflow(run!.deck) > 0 ? 6 : 0.4) : 0,
    (g) => {
      const n = g.r.range(1, Math.max(1, Math.min(3, hand(g).length)));
      return self(g, hiderActor(g), "DiscardCards", {
        cardIds: g.r.sample(hand(g), n).map((c) => c.id),
      });
    },
  );
  add("AnswerSettlementPrompt", run?.scoring.watches.length ? 3 : 0, (g) => {
    const w = pickOne(
      g,
      g.run!.scoring.watches.filter((x) => x.answer === null),
    );
    if (w === undefined) return null;
    return self(
      g,
      g.r.chance(0.8) ? seekerActor(g) : hiderActor(g),
      "AnswerSettlementPrompt",
      {
        watchId: w.id,
        failed: g.r.chance(0.4),
      },
    );
  });
  add("AssignDuplicate", phase === "settlement" ? 2 : 0, (g) => {
    const dup = pickOne(g, handOf(g, (d) => d.id === "duplicate"));
    const target = pickOne(g, handOf(g, (d) => d.kind === "time_bonus"));
    if (dup === undefined || target === undefined) return null;
    return self(g, hiderActor(g), "AssignDuplicate", {
      duplicateCardId: dup.id,
      copiesCardId: target.id,
    });
  });
  add("SystemOnlyFromMember", 0.4, (g) => {
    const who = anyPlayer(g);
    if (who === undefined) return null;
    const type = g.r.pick(
      [
        "ScoreRun",
        "ChangeHandLimit",
        "GrantDraw",
        "DetectEndGame",
        "RemoveFromDeck",
        "OpenReorder",
        "OpenSearch",
        "LapseSearch",
        "SetRewardModifier",
      ] as const,
    );
    const payload = type === "ChangeHandLimit"
      ? { delta: 1, cause: "probe" }
      : type === "RemoveFromDeck"
      ? { defIds: ["tb_2_3_5"], cause: "probe" }
      : type === "OpenReorder"
      ? { curseId: "probe", count: 3 }
      : type === "OpenSearch"
      ? { curseId: "probe", picks: 3 }
      : type === "SetRewardModifier"
      ? { modifier: "divine_blessing" }
      : type === "GrantDraw"
      ? { source: { kind: "powerup", cardId: "x" }, draw: 1, keep: "all" }
      : type === "DetectEndGame"
      ? { seekerId: who.id, offTransitFor: seconds(60), hidingSpot: null }
      : {};
    return { ...self(g, who, type, payload)!, mustReject: true };
  });

  // --- powerups
  const q0 = open;
  const play = (name: string, defId: string, weight: number, make: Maker) =>
    add(name, handOf(g, (d) => d.id === defId).length > 0 ? weight : 0, make);
  // A Veto pays for the Void and a Randomize for the Chasm: keep them then.
  const kept = (curse: string) =>
    hand(g).some((c) => c.defId === curse) ? 0.05 : 1;
  play(
    "PlayVeto",
    "veto",
    q0 !== undefined ? 6 * kept("x_curse_void") : 0,
    (g) => {
      const c = pickOne(g, handOf(g, (d) => d.id === "veto"))!;
      return self(g, hiderActor(g), "PlayVeto", {
        cardId: c.id,
        questionId: q0?.id,
      });
    },
  );
  play(
    "PlayRandomize",
    "randomize",
    q0 !== undefined ? 6 * kept("x_curse_chasm") : 0,
    (g) => {
      const c = pickOne(g, handOf(g, (d) => d.id === "randomize"))!;
      const mode = g.state.settings.diceMode;
      return self(g, hiderActor(g), "PlayRandomize", {
        cardId: c.id,
        questionId: q0?.id,
        hiderFix: hiderFix(g),
        ...(mode === "physical" || (mode === "either" && g.r.chance(0.5))
          ? { physicalDice: true }
          : {}),
      });
    },
  );
  for (const id of ["draw1_expand1", "discard2_draw3", "discard1_draw2"]) {
    play(`PlayDrawPowerup:${id}`, id, 2, (g) => {
      const c = pickOne(g, handOf(g, (d) => d.id === id))!;
      const x = id === "discard2_draw3" ? 2 : id === "discard1_draw2" ? 1 : 0;
      return self(g, hiderActor(g), "PlayDrawPowerup", {
        cardId: c.id,
        discardIds: otherIds(g, c, x),
      });
    });
  }
  play("PlayMove", "move", run?.endGame === null && seeking ? 4 : 0.2, (g) => {
    const c = pickOne(g, handOf(g, (d) => d.id === "move"))!;
    return self(g, hiderActor(g), "PlayMove", { cardId: c.id });
  });
  play("PlayDuplicate", "duplicate", 2, (g) => {
    const c = pickOne(g, handOf(g, (d) => d.id === "duplicate"))!;
    const target = pickOne(g, hand(g).filter((x) => x.id !== c.id));
    if (target === undefined) return null;
    return self(g, hiderActor(g), "PlayDuplicate", {
      cardId: c.id,
      targetCardId: target.id,
      questionId: q0?.id,
      hiderFix: hiderFix(g),
      discardIds: otherIds(g, c, 2).filter((id) => id !== target.id),
      stationId: g.r.pick(STATION_IDS),
    });
  });
  const timedCost = (c: CardInstance) =>
    cardDef(c.defId)!.costs.some((x) =>
      x.type === "physical" &&
      (x.timer !== undefined || x.mustCastImmediately === true)
    );
  // A Duplicate that copies a curse of the hand (E-35).
  const copyable = hand(g).filter((c) => cardDef(c.defId)?.kind === "curse");
  play(
    "PlayDuplicateCurse",
    "duplicate",
    copyable.length > 0 ? 4 : 0,
    (g) => {
      const dup = pickOne(g, handOf(g, (d) => d.id === "duplicate"))!;
      const casting = g.run!.curses.casting;
      const target = casting === null
        ? pickOne(g, copyable)
        : copyable.find((c) => c.defId === casting.defId);
      if (target === undefined) return null;
      const { cardId: _spent, ...cast } = castPayload(g, target, dup);
      return self(g, hiderActor(g), "PlayDuplicate", {
        cardId: dup.id,
        targetCardId: target.id,
        cast,
      });
    },
  );
  play(
    "StartDuplicateCurseCost",
    "duplicate",
    copyable.some(timedCost) && run?.curses.casting === null ? 3 : 0,
    (g) => {
      const dup = pickOne(g, handOf(g, (d) => d.id === "duplicate"))!;
      const target = pickOne(g, copyable.filter(timedCost));
      if (target === undefined) return null;
      return self(g, hiderActor(g), "StartCurseCost", {
        cardId: dup.id,
        copyOf: target.id,
      });
    },
  );
  add(
    "EnterRandomizeRoll",
    run?.randomizePending?.stage === "roll" ? 8 : 0,
    (g) =>
      self(g, seekerActor(g), "EnterRandomizeRoll", {
        roll: g.r.range(1, Math.max(1, g.run!.randomizePending!.pool.length)),
      }),
  );
  add(
    "SubmitRandomizeRadius",
    run?.randomizePending?.stage === "radius" ? 8 : 0,
    (g) =>
      self(g, seekerActor(g), "SubmitRandomizeRadius", {
        customRadius: length(g),
      }),
  );

  // --- curses
  const curses = hand(g).filter((c) => cardDef(c.defId)?.kind === "curse");
  const startable = curses.filter(timedCost);
  add(
    "StartCurseCost",
    startable.length > 0 && run?.curses.casting === null ? 3 : 0,
    (g) => {
      const c = pickOne(g, startable)!;
      return self(g, hiderActor(g), "StartCurseCost", { cardId: c.id });
    },
  );
  add(
    "AbandonCurseCost",
    run?.curses.casting ? 1 : 0,
    (g) =>
      self(g, hiderActor(g), "AbandonCurseCost", {
        castId: g.run!.curses.casting!.castId,
      }),
  );
  add(
    "CastCurse",
    curses.length > 0 || run?.deck.castNow.length ? 5 : 0,
    (g) => {
      const casting = g.run!.curses.casting;
      const pool = casting === null
        ? [...curses.filter((c) => !timedCost(c)), ...g.run!.deck.castNow]
        : curses.filter((c) => c.id === casting.cardId);
      // The cards with the most rules of their own are cast more often.
      const keen = pool.filter((c) => KEEN_CASTS.has(c.defId));
      const c = pickOne(g, keen.length > 0 && g.r.chance(0.5) ? keen : pool);
      return c === undefined
        ? null
        : self(g, hiderActor(g), "CastCurse", castPayload(g, c));
    },
  );
  const live = liveCurses(g);
  const onCurse = (
    name: string,
    weight: number,
    type: PlayIntent["type"],
    who: "hider" | "seeker" | "any",
    applies: (c: CurseInstance) => boolean,
    extra: (g: Gx) => Record<string, unknown> = () => ({}),
  ) =>
    add(name, live.some(applies) ? weight : 0, (g) => {
      const c = pickOne(g, liveCurses(g).filter(applies));
      if (c === undefined) return null;
      const actor = who === "hider"
        ? hiderActor(g)
        : who === "seeker"
        ? seekerActor(g)
        : anyPlayer(g);
      return self(g, actor, type, { curseId: c.id, ...extra(g) });
    });
  const gateIs = (s: "open" | "claimed") => (c: CurseInstance) =>
    c.gate !== null && c.gate.status === s;
  onCurse(
    "ConfirmCurseClear",
    5,
    "ConfirmCurseClear",
    "hider",
    gateIs("claimed"),
  );
  onCurse(
    "DisputeCurseClear",
    0.8,
    "DisputeCurseClear",
    "hider",
    gateIs("claimed"),
  );
  onCurse(
    "StartCurseDwell",
    3,
    "StartCurseDwell",
    "seeker",
    (c) => gateIs("open")(c) && c.gate!.dwell !== null,
  );
  onCurse(
    "ClaimCurseClear",
    6,
    "ClaimCurseClear",
    "seeker",
    gateIs("open"),
    () => ({
      evidence: [
        { kind: "photo", ref: "m2" },
        { kind: "text", ref: "t" },
        { kind: "number", ref: "1" },
        { kind: "video", ref: "v" },
        { kind: "link", ref: "l" },
      ],
    }),
  );
  onCurse(
    "SatisfyCurseConstraint",
    4,
    "SatisfyCurseConstraint",
    "seeker",
    (c) => c.constraint !== null && !c.constraint.satisfied,
    (g) => ({
      evidence: [{ kind: "photo", ref: "m3" }, { kind: "text", ref: "t" }],
      category: g.r.pick(["matching", "measuring", "radar"]),
    }),
  );
  onCurse(
    "StartCurseCooldown",
    1.5,
    "StartCurseCooldown",
    "seeker",
    (c) =>
      (c.gate?.attemptCooldown ?? null) !== null || c.timed?.cooldown != null,
    () => ({ key: "attempt" }),
  );
  onCurse(
    "LogHangmanResult",
    2,
    "LogHangmanResult",
    "any",
    (c) => c.subgame !== null,
    (g) => ({
      result: g.r.pick(["seekers_lost", "hider_missed_reply"] as const),
    }),
  );
  onCurse(
    "SetSpottyMapping",
    1.5,
    "SetSpottyMapping",
    "seeker",
    (c) => c.rest?.kind === "category_disable",
    (g) => ({
      categories: g.r.shuffle(defaultMapping(g.state.settings.size)),
    }),
  );
  onCurse(
    "RollSpottyCategory",
    4,
    "RollSpottyCategory",
    "seeker",
    (c) => c.rest?.kind === "category_disable",
    (g) => g.r.chance(0.3) ? { face: g.r.range(1, 6) } : {},
  );
  onCurse(
    "CompleteForcedAction",
    3,
    "CompleteForcedAction",
    "seeker",
    (c) => c.rest?.kind === "forced_action",
  );
  onCurse(
    "ReportWatchFailure",
    1.5,
    "ReportWatchFailure",
    "any",
    (c) => c.watch !== null,
  );

  // --- expansion: time traps
  const traps = run?.timeTraps.filter((t) => t.triggeredAt === null) ?? [];
  play("PlaceTimeTrap", "x_time_trap", seeking ? 3 : 0.2, (g) => {
    const c = pickOne(g, handOf(g, (d) => d.id === "x_time_trap"))!;
    return self(g, hiderActor(g), "PlaceTimeTrap", {
      cardId: c.id,
      stationId: g.r.chance(0.04) ? "st-none" : g.r.pick(STATION_IDS),
    });
  });
  add("TriggerTimeTrap", traps.length > 0 ? 3 : 0, (g) => {
    const open = g.run!.timeTraps.filter((t) => t.triggeredAt === null);
    const trap = pickOne(g, open);
    if (trap === undefined) return null;
    const roll = g.r.next();
    if (roll < 0.55) {
      // The seekers' track shows a pass between the placement and now.
      const span = g.now.since(trap.placedAt).total("millisecond");
      const at = trap.placedAt.add({
        milliseconds: Math.floor(g.r.next() * Math.max(0, span)),
      });
      g.w.passes.passes.set(trap.stationId, at);
      return sys(g, "TriggerTimeTrap", { trapId: trap.id });
    }
    // A claim with no track behind it, or one from either side.
    return self(
      g,
      g.r.chance(0.7) ? seekerActor(g) : hiderActor(g),
      "TriggerTimeTrap",
      { trapId: g.r.chance(0.03) ? "no-trap" : trap.id },
    );
  });

  // --- expansion: special curses
  const special = (kind: string) => (c: CurseInstance) =>
    c.special?.kind === kind;
  onCurse(
    "PredictQuestion",
    4,
    "PredictQuestion",
    "hider",
    special("prediction"),
    (g) => ({
      catalogId: g.r.chance(0.05)
        ? "no.such.question"
        : g.r.pick(questionsForSize(g.state.settings.size)).id,
    }),
  );
  onCurse(
    "GuessLongShotStation",
    20,
    "GuessLongShotStation",
    "seeker",
    (c) => c.special?.kind === "long_shot" && c.special.outcome === null,
    (g) => ({
      stationId: g.r.chance(0.08) ? "st-none" : g.r.pick(STATION_IDS),
    }),
  );
  onCurse(
    "SubmitSniperPhoto",
    30,
    "SubmitSniperPhoto",
    "seeker",
    (c) =>
      c.special?.kind === "sniper" && c.special.outcome === null &&
      c.special.photo === null,
    (g) => ({
      // The device clock may be early or late; the rules clamp it.
      capturedAt: g.now.subtract({ seconds: g.r.range(-5, 75) }),
      evidence: g.r.chance(0.9)
        ? [{ kind: "photo", ref: "sn1" }]
        : [{ kind: "text", ref: "no photo" }],
    }),
  );
  const photoSent = (c: CurseInstance) =>
    c.special?.kind === "sniper" && c.special.outcome === null &&
    c.special.photo !== null;
  onCurse("ConfirmSniperPhoto", 12, "ConfirmSniperPhoto", "hider", photoSent);
  onCurse("RejectSniperPhoto", 12, "RejectSniperPhoto", "hider", photoSent);

  // --- expansion: deck operations (Prophet, Empty Mind)
  add("ReorderTop", run?.deck.reorder ? 9 : 0, (g) => {
    const open = g.run!.deck.reorder!;
    const top = g.run!.deck.drawPile.slice(0, open.count).map((c) => c.id);
    const order = g.r.shuffle(top);
    return self(
      g,
      hiderActor(g),
      "ReorderTop",
      { order: g.r.chance(0.05) ? order.slice(1) : order },
    );
  });
  add("SearchPick", run?.deck.search ? 9 : 0, (g) => {
    const open = g.run!.deck.search!;
    const eligible = g.run!.deck.drawPile.filter((c) =>
      cardDef(c.defId)?.play.kind !== "immediately_on_keep"
    );
    return self(g, hiderActor(g), "SearchPick", {
      cardIds: g.r.sample(eligible, open.picks).map((c) => c.id),
    });
  });

  // --- corrections
  const corrections = state.corrections;
  const lastQ = run === undefined
    ? undefined
    : [...run.questions].reverse().find((q) => q.answer !== null);
  add("ProposeCorrection", 1.2, (g) => {
    const run = currentRun(g.state);
    if (run === undefined) return null;
    const kind = g.r.pick(
      [
        "fix_answer",
        "revert_curse_clear",
        "adjust_clock",
        "restore_card",
        "adjust_bonus",
        "change_station",
      ] as const,
    );
    let change: unknown;
    switch (kind) {
      case "fix_answer":
        change = {
          kind,
          questionId: lastQ?.id,
          answer: {
            kind: g.r.pick(["yes", "no", "closer", "further"] as const),
          },
          wrongInputFix: g.r.chance(0.5),
        };
        break;
      case "revert_curse_clear":
        change = { kind, curseId: pickOne(g, run.curses.instances)?.id };
        break;
      case "adjust_clock":
        change = { kind, runId: run.id, delta: minutes(g.r.range(-5, 8)) };
        break;
      case "restore_card":
        change = {
          kind,
          runId: run.id,
          cardId: pickOne(g, run.deck.discardPile)?.id,
        };
        break;
      case "adjust_bonus":
        change = g.r.chance(0.5) && run.scoring.awards.length > 0
          ? {
            kind,
            runId: run.id,
            op: { type: "revoke", awardId: g.r.pick(run.scoring.awards).id },
          }
          : {
            kind,
            runId: run.id,
            op: {
              type: "award",
              source: { kind: "curse_penalty", defId: "curse_zoologist" },
              amount: minutes(g.r.range(1, 10)),
            },
          };
        break;
      default:
        change = { kind, runId: run.id, stationId: g.r.pick(STATION_IDS) };
    }
    return self(g, anyPlayer(g), "ProposeCorrection", {
      change,
      reason: "simulated",
    });
  });
  const proposed = corrections.corrections.filter((c) =>
    c.status === "proposed"
  );
  const onProposal = (
    name: string,
    weight: number,
    type: PlayIntent["type"],
    extra: (g: Gx) => Record<string, unknown> = () => ({}),
  ) =>
    add(name, proposed.length > 0 ? weight : 0, (g) => {
      const c = pickOne(
        g,
        g.state.corrections.corrections.filter((x) => x.status === "proposed"),
      );
      if (c === undefined) return null;
      const who = type === "ForceCorrection"
        ? g.players.find((p) => p.isHost)
        : anyPlayer(g);
      return self(g, who, type, { correctionId: c.id, ...extra(g) });
    });
  onProposal("ApproveCorrection", 6, "ApproveCorrection");
  onProposal("RejectCorrection", 0.8, "RejectCorrection");
  onProposal(
    "ForceCorrection",
    1,
    "ForceCorrection",
    () => ({ confirmed: true }),
  );
  add("OpenDispute", 0.5, (g) => {
    const kind = g.r.pick(
      [
        "question",
        "curse_clear",
        "curse_cost",
        "found",
        "award",
        "other",
      ] as const,
    );
    const run = currentRun(g.state);
    const id = kind === "question"
      ? lastQ?.id
      : kind === "curse_clear" || kind === "curse_cost"
      ? pickOne(g, run?.curses.instances ?? [])?.id
      : kind === "found"
      ? run?.id
      : kind === "award"
      ? pickOne(g, run?.scoring.awards ?? [])?.id
      : "x";
    return self(g, anyPlayer(g), "OpenDispute", {
      subject: { kind, id: id ?? "none" },
      requestPause: g.r.chance(0.2),
    });
  });
  add(
    "WithdrawDispute",
    corrections.disputes.some((d) => d.status === "open") ? 1 : 0,
    (g) => {
      const d = pickOne(
        g,
        g.state.corrections.disputes.filter((x) => x.status === "open"),
      );
      if (d === undefined) return null;
      return self(
        g,
        g.players.find((p) => p.id === d.openedBy),
        "WithdrawDispute",
        { disputeId: d.id },
      );
    },
  );

  // --- start
  if (game.status === "lobby") {
    return [[
      "StartGame",
      1,
      (g) =>
        self(g, g.players.find((p) => p.isHost), "StartGame", {
          hidingOrder: g.r.shuffle(g.w.teams),
          rngSeedCommitment: `commit-${g.w.seed}`,
          startLocation: g.r.chance(0.5) ? { lat: 47.0, lon: 8.0 } : null,
        }),
    ]];
  }
  return entries;
}

/** One random intent, or `null` if the menu held nothing usable. */
export function generate(
  w: World,
  pressure: number,
): { pick: Pick; name: string } | null {
  const state = w.sim.state;
  const players = activePlayers(state.game);
  const run = activeRun(state);
  const hiderTeam = run?.hiderTeamId ?? state.game.hiderTeamId;
  const g: Gx = {
    w,
    r: w.rnd,
    state,
    now: w.clock.now(),
    run,
    players,
    hiders: players.filter((p) => p.teamId === hiderTeam),
    seekers: players.filter((p) => p.teamId !== hiderTeam),
    pressure,
  };
  const entries = build(g).filter(([, weight]) => weight > 0);
  for (let attempt = 0; attempt < 6 && entries.length > 0; attempt++) {
    const [name, , make] = w.rnd.weighted(
      entries.map((e) => [e, e[1]] as const),
    );
    const picked = make(g);
    if (picked !== null) return { pick: picked, name };
  }
  return null;
}
