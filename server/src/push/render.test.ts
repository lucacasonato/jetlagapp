import { assert, assertEquals, assertThrows } from "@std/assert";
import type { TimeZoneId } from "@jetlag/time";
import en from "../../../messages/en/push.json" with { type: "json" };
import { messageKeys, PUSH_MESSAGES, type PushId } from "./messages.ts";
import { JsonPushCatalog, pushCatalog, PushRenderer } from "./render.ts";

const renderer = new PushRenderer();
const ZURICH = "Europe/Zurich" as TimeZoneId;

/** Arguments that make each message render. */
const ARGS: Partial<Record<PushId, Record<string, unknown>>> = {
  game_paused: { reason: "technical" },
  game_day_ended: { dayIndex: 2 },
  game_day_starting: { dayIndex: 2 },
  game_day_started: { dayIndex: 2 },
  hiding_period_started_hider: {
    duration: Temporal.Duration.from({ minutes: 45 }),
  },
  hiding_period_started_seekers: {
    duration: Temporal.Duration.from({ minutes: 45 }),
  },
  run_scored: { hidingTime: Temporal.Duration.from({ seconds: 12527 }) },
  run_aborted: { reason: "did_not_hide" },
};

Deno.test("the catalog has title and body for exactly the notifications in code", () => {
  assertEquals(
    new Set(Object.keys(en)),
    new Set(Object.values(PUSH_MESSAGES).flat()),
  );
});

Deno.test("every notification renders in the source locale without errors", () => {
  for (const id of Object.keys(PUSH_MESSAGES) as PushId[]) {
    const keys = messageKeys(id);
    for (const key of [keys.title, keys.body]) {
      const text = pushCatalog.format("en", key, ARGS[id] ?? {}, {
        timeZone: ZURICH,
      });
      assert(text !== undefined && text !== "", `${key} did not render`);
      assert(!text.includes("{$"), `${key}: ${text}`);
    }
  }
});

Deno.test("selectors and durations render as written", () => {
  const render = (id: PushId, args: Record<string, unknown>) =>
    renderer.render({ id, locale: "en", args });
  assertEquals(
    render("game_paused", { reason: "safety" }).body,
    "Paused for safety. Stay where you are.",
  );
  assertEquals(
    render("game_paused", { reason: "other" }).body,
    "The game clock is stopped.",
  );
  assertEquals(
    render("game_day_ended", { dayIndex: 2 }).title,
    "Game day 2 is over",
  );
  assertEquals(
    render("run_scored", {
      hidingTime: Temporal.Duration.from({ seconds: 12527 }),
    }).body,
    "Hiding time: 3:28:47.",
  );
  assertEquals(
    render("hiding_period_started_seekers", {
      duration: Temporal.Duration.from({ minutes: 45 }),
    }).body,
    "Seeking starts in 45 minutes.",
  );
  assertEquals(
    render("run_aborted", { reason: "host" }).body,
    "The host aborted the run.",
  );
  assertEquals(
    render("run_aborted", { reason: "something_new" }).body,
    "The run was aborted.",
  );
});

Deno.test("no markup reaches a push", () => {
  for (const [key, value] of Object.entries(en)) {
    assert(!/\{[#/]/.test(value), key);
  }
});

Deno.test("locales resolve by region, then language, then en", () => {
  const de = Object.fromEntries(
    Object.entries(en).map(([k, v]) => [k, `de ${v}`]),
  );
  const r = new PushRenderer(new JsonPushCatalog({ en, de, "pt-BR": en }));
  assertEquals(r.resolveLocale(["de-CH", "en"]), "de");
  assertEquals(r.resolveLocale(["DE"]), "de");
  assertEquals(r.resolveLocale(["pt-br"]), "pt-BR");
  assertEquals(r.resolveLocale(["ja", "de-AT"]), "de");
  assertEquals(r.resolveLocale(["ja"]), "en");
  assertEquals(r.resolveLocale([]), "en");
});

Deno.test("a message with a missing argument becomes the generic text", () => {
  const rendered = renderer.render({
    id: "hiding_period_started_hider",
    locale: "en",
    args: {},
  });
  assertEquals(rendered, {
    title: "Check your game",
    body: "Open the app for details.",
  });
  assertEquals(
    renderer.render({ id: "run_aborted", locale: "en", hideDetails: true }),
    rendered,
  );
});

Deno.test("a catalog without the generic message is an error, not an empty push", () => {
  const broken = new PushRenderer(new JsonPushCatalog({ en: {} }));
  assertThrows(() => broken.render({ id: "game_started", locale: "en" }));
});
