// The visibility canary: one scripted game through the real server. Values are
// planted in everything only the hider team may know, and every byte that
// reaches a seeker, a spectator or a lock screen is searched for them
// (TEST-02, 05 §11.3).
//
// The game has two runs. Team A (ada, bo) hides the first; team B (cy, di)
// hides the second, so the seekers of run 1 become the hider team, and the
// hiders become seekers who must not learn run 2.
import { assert, assertEquals } from "@std/assert";
import { minutes } from "@jetlag/time";
import type {
  CardDefId,
  CardInstance,
  GeoFix,
  QuestionDefId,
  StationId,
} from "@jetlag/rules";
import {
  ANN1,
  ANN2,
  ANNOTATION_CANARIES,
  CANARIES,
  heldCard,
  R1,
  R2,
  REVEAL_RULES,
} from "./canaries.ts";
import { findLeaks, findSeekerLeaks, seen } from "./search.ts";
import { GAME, type Name, World } from "./world.ts";

const fix = (
  p: { lat: number; lon: number },
  at: Temporal.Instant,
): GeoFix => ({ ...p, accuracyM: 5, fixAt: at });

const photo = (marker: string) =>
  new TextEncoder().encode(`${marker}-${"x".repeat(2000)}`);

/** Where the seekers stand. Public: seekers share their own positions. */
const SEEKERS_AT = { lat: 47.0, lon: 8.0 };

/** Positions the seekers' phones upload. Not canaries: their side may see them. */
const SEEKER_UPLINK = {
  cy: { lat: 47.3700123, lon: 8.5300456 },
  ada: { lat: 47.3600789, lon: 8.5200321 },
} as const;

const card = (defs: readonly CardInstance[], defId: string) => {
  const found = defs.find((c) => c.defId === defId);
  if (found === undefined) throw new Error(`no ${defId} in the hand`);
  return found.id;
};

Deno.test("canary: a scripted game leaks nothing to seekers, spectators or lock screens", async () => {
  const w = await World.create({
    deck: {
      entries: [
        { defId: "move", count: 1 },
        { defId: "veto", count: 1 },
        { defId: "tb_6_9_15", count: 1 },
        { defId: "tb_2_3_5", count: 4 },
        { defId: "x_curse_post_office", count: 1 },
        { defId: "x_curse_trickster", count: 1 },
        { defId: "x_curse_soothsayer", count: 1 },
        { defId: "x_curse_gilded_inquiry", count: 1 },
        { defId: "curse_right_turn", count: 2 },
      ] as { defId: CardDefId; count: number }[],
    },
  });
  try {
    for (const name of ["ada", "bo", "cy", "di", "eve"] as Name[]) {
      await w.connect(name);
    }
    const now = () => w.sim.clock.now();
    const run = () => w.play.runs.at(-1)!;

    const ask = async (
      as: Name,
      catalogId: string,
      hider: { lat: number; lon: number },
    ) => {
      await w.submit(as, "AskQuestion", {
        catalogId: catalogId as QuestionDefId,
        askFix: fix(SEEKERS_AT, now()),
        manualPin: false,
        hiderFix: fix(hider, now()),
      });
      return run().questions.at(-1)!;
    };
    // A phone's position upload over the WebSocket (SRV-09).
    const uploads = new Map<Name, number>();
    const upload = async (as: Name, p: { lat: number; lon: number }) => {
      const batchSeq = uploads.get(as) ?? 0;
      uploads.set(as, batchSeq + 1);
      await w.say(as, {
        t: "loc",
        game: "gam_1",
        batchSeq,
        fixes: [{
          at: now().toString({ fractionalSecondDigits: 3 }),
          lat: p.lat,
          lng: p.lon,
          acc: 5,
          src: "fg",
        }],
      });
    };
    // Rewards open themselves. The hider keeps the first cards of each offer,
    // so that the questions can close.
    const pickOffers = async (as: Name) => {
      for (let i = 0; i < 10 && run().deck.offer !== null; i++) {
        const offer = run().deck.offer!;
        await w.submit(as, "ResolveDrawOffer", {
          offerId: offer.id,
          keep: offer.revealed.slice(0, offer.keep).map((c) => c.id),
        });
      }
      assertEquals(run().deck.offer, null);
    };

    // Seekers' annotations of the run being played, over HTTP. Answers are
    // observations like every other byte.
    const annPath = () => `/v1/games/${GAME}/runs/${run().id}/annotations`;
    const annotationWrite = async (
      as: Name,
      method: "POST" | "PATCH" | "DELETE",
      path: string,
      body: unknown,
      status = 200,
    ) => {
      const response = await w.send(as, method, path, body);
      const text = await response.text();
      w.record(as, "http", "none", `annotation ${method} (${status})`, text);
      assertEquals(response.status, status, text);
      await w.drain();
      return text;
    };
    const annotate = async (
      as: Name,
      shape: unknown,
      then?: (id: string) => Promise<void>,
    ) => {
      const text = await annotationWrite(as, "POST", annPath(), { shape });
      const id = (JSON.parse(text) as { annotation: { id: string } })
        .annotation.id;
      await then?.(id);
      return id;
    };

    // -- run 1: team A hides ---------------------------------------------------
    await w.submit("ada", "StartGame", {
      hidingOrder: [...w.game.config.roster.teams],
      rngSeedCommitment: "commitment",
      startLocation: { lat: 46.5, lon: 7.5 },
    } as never);
    await w.submit("ada", "StartHidingPeriod");
    await w.submit("ada", "DeclareStation", {
      stationId: R1.stationId as StationId,
      anchorFix: R1.station,
    });
    await w.advance(minutes(30));
    assertEquals(run().phase, "seeking");

    // The hider's phone uploads its position, and so do the seekers'. The
    // fan-out sends positions in frames at most once a second, so the clock
    // moves on before the frames are read.
    await upload("ada", R1.uplink);
    await upload("cy", SEEKER_UPLINK.cy);
    await w.advance(Temporal.Duration.from({ seconds: 2 }));
    // Positive controls: the fan-out ran. A seeker sees the other seeker, the
    // hider's teammate sees the hider, and nobody else sees the hider.
    const frames = (user: Name) =>
      w.observations.filter((o) =>
        o.user === user && o.label === "location frame"
      );
    assert(
      frames("di").some((o) => o.text.includes(String(SEEKER_UPLINK.cy.lat))),
      "a seeker got no position of a teammate",
    );
    assert(
      frames("bo").some((o) => o.text.includes(String(R1.uplink.lat))),
      "the hider's teammate got no position of the hider",
    );
    assert(
      frames("ada").some((o) => o.text.includes(String(SEEKER_UPLINK.cy.lat))),
      "the hider got no position of the seekers (tracker)",
    );
    for (const user of ["cy", "di", "eve"] as Name[]) {
      assert(
        !frames(user).some((o) => o.text.includes(String(R1.uplink.lat))),
        `${user} got the hider's position`,
      );
    }

    // The seekers draw on the map (SRV-22): every kind, an edit and a delete.
    // The hider team and the spectator try to read and write, and are refused.
    const pin1 = await annotate("cy", {
      kind: "pin",
      point: ANN1.pin,
      note: ANN1.pinNote,
    });
    await annotate("di", {
      kind: "area",
      purpose: "eliminate",
      ring: ANN1.ring,
      note: null,
    });
    await annotate("cy", { kind: "label", point: ANN1.pin, text: ANN1.label });
    await annotate("cy", {
      kind: "station",
      stationId: "stn_public_1",
      mark: "cleared",
      note: ANN1.stationNote,
    });
    await annotate("di", {
      kind: "line",
      points: [ANN1.pin, ANN1.pin],
      note: ANN1.deletedNote,
    }, async (id) => {
      await annotationWrite("cy", "DELETE", `${annPath()}/${id}`, undefined);
    });
    await annotationWrite("di", "PATCH", `${annPath()}/${pin1}`, {
      shape: { kind: "pin", point: ANN1.moved, note: ANN1.pinNote },
    });
    for (const outsider of ["ada", "bo", "eve"] as Name[]) {
      await annotationWrite(outsider, "POST", annPath(), {
        shape: { kind: "pin", point: ANN1.pin, note: null },
      }, 403);
      await annotationWrite(outsider, "PATCH", `${annPath()}/${pin1}`, {
        shape: { kind: "pin", point: ANN1.pin, note: null },
      }, 403);
      await annotationWrite(
        outsider,
        "DELETE",
        `${annPath()}/${pin1}`,
        undefined,
        403,
      );
      const list = await w.get(outsider, annPath());
      w.record(
        outsider,
        "http",
        "none",
        `annotations list (${list.status})`,
        await list.text(),
      );
      assertEquals(list.status, 403);
    }

    // A pause and a resume.
    await w.submit("cy", "Pause", { reason: "safety", note: "stretch" });
    await w.submit("ada", "ForceResume", { confirmed: true });

    // A computed answer, and the reward draw the hider picks from.
    let q = await ask("cy", "radar.r1", R1.fix);
    await w.submit("ada", "SendAnswer", {
      questionId: q.id,
      how: "computed",
      answerFix: fix(R1.fix, now()),
    } as never);
    await pickOffers("ada");

    // A photo question: one photo sent, one only uploaded.
    q = await ask("cy", "photo.tree", R1.fix);
    const draft = await w.uploadMedia(
      "ada",
      "answer_photo",
      photo(R1.draftPhoto),
    );
    const sent = await w.uploadMedia(
      "ada",
      "answer_photo",
      photo(R1.sentPhoto),
    );
    await w.readMedia(draft, "draft before the answer");
    await w.readMedia(sent, "sent before the answer");
    await w.submit("ada", "SendAnswer", {
      questionId: q.id,
      how: "human",
      answer: { kind: "photo", mediaIds: [sent] },
    } as never);
    // The intent hands the file over (05 §3.4). Nothing calls this yet.
    w.media.markCommitted(sent, now());
    w.markProcessed(sent);
    await w.readMedia(draft, "draft after the answer");
    await w.readMedia(sent, "sent after the answer");

    // The hider's whole hand, so that cards can be played.
    await w.submit("system", "ChangeHandLimit", {
      unlimited: true,
      cause: "canary",
    } as never);
    await w.submit("system", "GrantDraw", {
      source: { kind: "powerup", cardId: "canary" },
      draw: run().deck.drawPile.length,
      keep: "all",
    } as never);
    const hand = () => run().deck.hand;
    const held = hand().find((c) => c.defId === R1.heldCardDef);
    assert(held !== undefined);
    const canaries = [...CANARIES, heldCard(held.id)];

    // Trickster: the next three questions are in its window. The lie is used
    // once, and only the hider team knows.
    await w.submit("ada", "CastCurse", {
      cardId: card(hand(), "x_curse_trickster"),
      discard: { cardIds: [card(hand(), "curse_right_turn")] },
    } as never);
    q = await ask("cy", "radar.r2", R1.fix);
    await w.submit("ada", "SendAnswer", {
      questionId: q.id,
      how: "override",
      answer: { kind: "no" },
      answerFix: fix(R1.trickAnswerFix, now()),
    } as never);
    await pickOffers("ada");

    // A veto.
    q = await ask("cy", "radar.r3", R1.fix);
    await w.submit("ada", "PlayVeto", {
      cardId: card(hand(), "veto"),
      questionId: q.id,
    });

    // Soothsayer: a prediction that only the hider team knows, and a miss.
    await w.submit("ada", "CastCurse", {
      cardId: card(hand(), "x_curse_soothsayer"),
      discard: { cardIds: [card(hand(), "curse_right_turn")] },
    } as never);
    const soothsayer = run().curses.instances.find((c) =>
      c.defId === "x_curse_soothsayer"
    )!;
    await w.submit("ada", "PredictQuestion", {
      curseId: soothsayer.id,
      catalogId: R1.prediction,
    } as never);
    q = await ask("cy", "radar.r4", R1.fix);
    await w.submit("ada", "SendAnswer", {
      questionId: q.id,
      how: "computed",
      answerFix: fix(R1.fix, now()),
    } as never);
    await pickOffers("ada");

    // Gilded Inquiry: a secret question that traps the seekers.
    await w.submit("ada", "CastCurse", {
      cardId: card(hand(), "x_curse_gilded_inquiry"),
      secret: R1.gildedSecret,
    } as never);

    // A curse that carries the hider's home address and a condition fact.
    w.conditions.results.set("seekers_near_post_office", {
      check: "computed",
      pass: true,
      seekers: [],
      facts: { fact: R1.conditionFact },
    });
    await w.submit("ada", "CastCurse", {
      cardId: card(hand(), "x_curse_post_office"),
      assertions: ["post_office_open_next_hour"],
      homeAddress: R1.homeAddress,
    } as never);

    // The Move: the hand is discarded, the zone goes to a new station.
    await w.submit("ada", "PlayMove", { cardId: card(hand(), "move") });
    await w.submit("ada", "DeclareStation", {
      stationId: R1.moveStationId as StationId,
      anchorFix: R1.moveStation,
    });
    await w.advance(minutes(11));

    // The end game, and the one correction of the pin.
    await w.submit("ada", "DeclareEndGame", { hidingSpot: R1.spot });
    await w.submit("ada", "CorrectHidingSpot", {
      spot: R1.spotCorrected,
      publiclyAccessible: true,
    });

    await w.submit("cy", "ClaimFound");
    await w.submit("ada", "ConfirmFound");
    await pickOffers("ada");
    await w.submit("system", "ScoreRun");
    assertEquals(w.play.runs.length, 2);

    await w.readAllStreams("end of run 1");
    await w.readMedia(draft, "draft at the end of run 1");
    await w.readMedia(sent, "sent at the end of run 1");

    // -- run 2: team B hides, team A seeks ------------------------------------
    await w.submit("cy", "StartHidingPeriod");
    await w.submit("cy", "DeclareStation", {
      stationId: R2.stationId as StationId,
      anchorFix: R2.station,
    });
    await w.advance(minutes(30));
    // The hiders of run 1 seek now: their positions go to their own side, and
    // the new hider's to team B only.
    await upload("cy", R2.uplink);
    await upload("ada", SEEKER_UPLINK.ada);
    await w.advance(Temporal.Duration.from({ seconds: 2 }));
    assert(
      frames("bo").some((o) =>
        o.facts.has("RunPlanningStarted#1") &&
        o.text.includes(String(SEEKER_UPLINK.ada.lat))
      ),
      "a run 2 seeker got no position of a teammate",
    );
    for (const user of ["ada", "bo", "eve"] as Name[]) {
      assert(
        !frames(user).some((o) => o.text.includes(String(R2.uplink.lat))),
        `${user} got the run 2 hider's position`,
      );
    }
    // The new seekers draw. The new hiders, who drew in run 1, are refused.
    await annotate("ada", {
      kind: "pin",
      point: ANN2.pin,
      note: ANN2.pinNote,
    });
    for (const outsider of ["cy", "di", "eve"] as Name[]) {
      const list = await w.get(outsider, annPath());
      w.record(
        outsider,
        "http",
        "none",
        `run 2 annotations list (${list.status})`,
        await list.text(),
      );
      assertEquals(list.status, 403);
    }
    q = await ask("ada", "radar.r1", R2.fix);
    await w.submit("cy", "SendAnswer", {
      questionId: q.id,
      how: "computed",
      answerFix: fix(R2.fix, now()),
    } as never);
    const draft2 = await w.uploadMedia(
      "cy",
      "answer_photo",
      photo(R2.draftPhoto),
    );
    await w.readMedia(draft2, "run 2 draft");
    await w.submit("cy", "DeclareEndGame", { hidingSpot: R2.spot });
    await w.submit("ada", "ClaimFound");
    await w.submit("cy", "ConfirmFound");
    await pickOffers("cy");
    await w.submit("system", "ScoreRun");
    assertEquals(w.game.status, "completed");

    await w.readAllStreams("end of game");
    await w.drain();

    // -- the search ---------------------------------------------------------
    assertEquals(findLeaks(w.observations, canaries), []);
    // The seekers' annotations reach the seekers of their run and no one else.
    assertEquals(findSeekerLeaks(w.observations), []);
    for (const line of w.logs) {
      for (const canary of ANNOTATION_CANARIES) {
        for (const needle of canary.needles) {
          assert(!line.includes(needle), `log line holds ${canary.id}`);
        }
      }
    }
    // The control: the other seeker of each run got them live, and the
    // search finds them when they are handed to a hider.
    const live = (user: Name) =>
      seen(
        w.observations,
        (o) => o.user === user && o.channel === "ws",
        ANNOTATION_CANARIES,
      );
    for (
      const id of ["r1.ann_pin", "r1.ann_area", "r1.ann_label", "r1.ann_moved"]
    ) assert(live("di").has(id) || live("cy").has(id), `${id} never went live`);
    assert(live("bo").has("r2.ann_pin"), "run 2 annotation never went live");
    const toHider = w.observations
      .filter((o) => o.user === "di")
      .map((o) => ({ ...o, user: "ada" as Name }));
    assert(
      findSeekerLeaks(toHider).some((l) => l.canary === "r1.ann_pin"),
      "a leak of an annotation would not be found",
    );

    // Logs go to nobody in the game, so no canary may be in them at all: no
    // coordinates, addresses or station ids (05 §13, "log-scan test").
    assert(w.logs.length > 0, "the server logged nothing");
    for (const line of w.logs) {
      for (const canary of canaries) {
        for (const needle of canary.needles) {
          assert(!line.includes(needle), `log line holds ${canary.id}`);
        }
      }
    }

    // -- the controls: the search can see what it looks for -----------------
    // Every channel carried something to seekers and to the hider team.
    const count = (channel: string, users: readonly string[]) =>
      w.observations.filter((o) =>
        o.channel === channel && users.includes(o.user)
      ).length;
    for (const channel of ["ws", "http", "media", "push", "outbox"]) {
      assert(count(channel, ["cy", "di", "eve"]) > 0, `seekers: ${channel}`);
    }
    for (const channel of ["ws", "http", "push", "outbox"]) {
      assert(count(channel, ["ada", "bo"]) > 0, `hiders: ${channel}`);
    }

    // The planted values do reach the hider team's stream. These are the ones
    // the events carry. The rest are never sent back by any route yet: the
    // uplinked positions (the ingest only stores them) and the photo bytes.
    const reached = seen(
      w.observations,
      (o) => o.stream === "hider_team",
      canaries,
    );
    for (
      const id of [
        "r1.station",
        "r1.fix",
        "r1.move_station",
        "r1.spot",
        "r1.condition",
        "r1.trickster",
        "r1.soothsayer",
        "r1.gilded",
        "r1.hand",
        "r2.station",
        "r2.fix",
        "r2.spot",
      ]
    ) assert(reached.has(id), `${id} never reached the hider stream`);

    // The Post Office address goes to the seeker side, and only there. Anyone
    // else who got it would have been a leak (no rule allows it).
    const address = seen(
      w.observations,
      (o) => o.stream === "seeker_side",
      canaries,
    );
    assert(address.has("r1.address"));

    // The sent photo is public once an answer commits it: seekers fetch it.
    const bytes = seen(
      w.observations,
      (o) => o.channel === "media" && o.user === "cy",
    );
    assert(bytes.has("r1.sent_photo"));
    // The draft stays with its owner. For everyone else the record is gone.
    for (const o of w.observations) {
      if (o.channel !== "media" || !o.label.startsWith("draft")) continue;
      if (o.user === "ada") continue;
      assert(o.label.includes("(404)"), `${o.user}: ${o.label}`);
    }

    // Log positions (SRV-13c). They are the targets of corrections, so only a
    // viewer who gets non-redacted targets may have them. Seekers and
    // spectators get them on items revealed at the end of a run and nowhere
    // else, so the gaps between positions never count hidden events.
    const items = w.observations.filter((o) => o.streamSeq !== undefined);
    const withPos = (stream: string) =>
      items.filter((o) => o.stream === stream && o.logSeq !== undefined);
    for (const o of items) {
      const where = `${o.user} ${o.stream} ${o.label} seq ${o.streamSeq}`;
      if (o.stream === "hider_team") {
        assertEquals(o.logSeq !== undefined, o.view !== "redacted", where);
      } else if (o.stream === "seeker_side" || o.stream === "spectator") {
        assertEquals(
          o.logSeq !== undefined,
          o.view === "revealed" && o.revealedBy === "end_of_run",
          where,
        );
      } else assertEquals(o.logSeq, undefined, where);
    }
    // The controls: the field does reach the hider stream, and the seekers
    // and spectators do see revealed items with it, over every channel.
    assert(withPos("hider_team").length > 0, "no log position on hider items");
    for (const stream of ["seeker_side", "spectator"]) {
      assert(withPos(stream).length > 0, `no revealed item on ${stream}`);
      assert(
        items.some((o) => o.stream === stream && o.logSeq === undefined),
        `${stream} has only positions`,
      );
    }
    for (const channel of ["ws", "http"] as const) {
      assert(
        items.some((o) => o.channel === channel && o.logSeq !== undefined),
        `no log position over ${channel}`,
      );
    }
    // Before the first reveal a seeker's stream carries no position at all.
    const early = items.filter((o) =>
      (o.stream === "seeker_side" || o.stream === "spectator") &&
      !o.facts.has("RunRevealed")
    );
    assert(early.length > 0, "no early seeker item observed");
    for (const o of early) assertEquals(o.logSeq, undefined, o.label);

    // Run reports (SRV-17). The same bytes for every member of the game, only
    // once the run is scored, and judged as the public stream above.
    for (const label of ["end of run 1", "end of game"]) {
      for (const run of w.play.runs) {
        const asked = w.reports.filter((r) =>
          r.label === label && r.runId === run.id
        );
        assertEquals(asked.length, 5, `${label} ${run.id}`);
        const scoredThen = label === "end of game" || run.index === 0;
        for (const r of asked) {
          assertEquals(r.status, scoredThen ? 200 : 404, `${r.user} ${label}`);
        }
        if (!scoredThen) continue;
        const texts = new Set(asked.map((r) => r.text));
        assertEquals(texts.size, 1, `${label} ${run.id}: same for everyone`);
        const body = JSON.parse(asked[0]!.text) as { items: unknown[] };
        assert(body.items.length > 0, `${run.id} has items`);
        if (label !== "end of game") continue;
        // It is the spectator stream's items of the run, and nothing else.
        assertEquals(
          body.items,
          JSON.parse(
            JSON.stringify(w.streams.ofRun(GAME, "spectator", run.id)),
          ),
        );
      }
    }
    const reportItems = w.observations.filter((o) =>
      o.label.includes("GET report (200)") && o.streamSeq !== undefined
    );
    assert(reportItems.length > 0, "no report item observed");
    for (const o of reportItems) assertEquals(o.stream, "spectator");
    // Hider-only values that no rule opens never reach a report, whoever asks:
    // the leak search above judged every report item as a spectator's. The
    // control is that what the end-of-run reveal does open is in them.
    const inReports = seen(
      w.observations,
      (o) => o.label.includes("GET report"),
      canaries,
    );
    assert(inReports.has("r1.spot"), "the revealed spot is in a report");
    for (
      const id of [
        "r1.fix",
        "r1.condition",
        "r1.trickster",
        "r1.soothsayer",
        "r1.gilded",
        "r1.hand",
        "r1.address",
        "r2.station",
        "r2.fix",
      ]
    ) assert(!inReports.has(id), `${id} reached a report`);

    // The search is not blind: what the hider team got, handed to a spectator,
    // is found, canary by canary.
    const handedOver = w.observations
      .filter((o) => o.stream === "hider_team")
      .map((o) => ({ ...o, user: "eve" as Name, stream: "spectator" }));
    const found = new Set(findLeaks(handedOver, canaries).map((l) => l.canary));
    for (const id of reached) {
      assert(
        found.has(id) || REVEAL_RULES.some((r) => r.canary === id),
        `a leak of ${id} would not be found`,
      );
    }
  } finally {
    await w.stop();
  }
});
