// Shared data for the DS-07 stories. Call these from a story's render, not at
// module load, because the fixtures use Temporal. Chat text is user text, so
// it is data here and not catalog copy.

import {
  avatarSvg,
  FIXTURE_TIME_ZONE,
  fixtureEpoch,
  fixtureStaticMap,
  fixtureThumbs,
  fixtureUsers,
} from "@jetlag/fixtures";
import { feedMessages } from "@jetlag/fixtures/messages";
import type {
  FeedAuthor,
  FeedItem,
  MediaThumb,
  MessageItem,
  RichBlock,
} from "./feed/feed.ts";
import { plainBlocks } from "./feed/rich.ts";
import { userText } from "./msg.ts";

const seconds = (n: number) => Temporal.Duration.from({ seconds: n });

/** Four people: the viewer first, two seekers and a hider. */
export function storyAuthors(): FeedAuthor[] {
  const users = fixtureUsers().slice(0, 4);
  const sides = [undefined, "seeker", "seeker", "hider"] as const;
  return users.map((user, i) => ({
    id: user.id,
    name: userText(user.displayName),
    src: `data:image/svg+xml,${encodeURIComponent(avatarSvg(user.avatar))}`,
    side: sides[i],
  }));
}

/** `count` abstract pictures as media thumbnails. */
export function storyMedia(
  count: number,
  kind: "image" | "video" = "image",
): MediaThumb[] {
  return fixtureThumbs(count).map((thumb, i) => ({
    id: `media-${i + 1}`,
    kind: i === 1 && kind === "video" ? "video" : "image",
    ...thumb,
    alt: i % 2 === 0 ? feedMessages.alt.platform : feedMessages.alt.tram,
    duration: i === 1 && kind === "video" ? seconds(42) : undefined,
  }));
}

/** About 100 peaks, 0 to 255: the shape of speech. */
export function storyPeaks(): number[] {
  return Array.from({ length: 100 }, (_, i) => {
    const swell = Math.abs(Math.sin(i / 9)) * 0.7 +
      Math.abs(Math.sin(i / 2.3)) * 0.3;
    return Math.round(Math.min(1, swell) * 255);
  });
}

/** A map picture for a location pin: a plain grid, no real place. */
export const storyStaticMap = fixtureStaticMap;

export const CHAT = {
  hello: "Anyone near the station? I can see the clock tower.",
  markdown: [
    {
      t: "p",
      c: [
        { t: "text", v: "Plan: " },
        { t: "strong", c: [{ t: "text", v: "ask radar first" }] },
        { t: "text", v: ", then " },
        { t: "em", c: [{ t: "text", v: "thermometer" }] },
        { t: "text", v: ". Not " },
        { t: "strike", c: [{ t: "text", v: "matching" }] },
        { t: "text", v: "." },
      ],
    },
    {
      t: "ol",
      items: [[{ t: "text", v: "Meet at the bridge" }], [{
        t: "text",
        v: "Take ",
      }, { t: "code", v: "tram 4" }], [{ t: "text", v: "Rules: " }, {
        t: "link",
        href: "https://example.test/rules",
        c: [{ t: "text", v: "the rulebook" }],
      }]],
    },
  ],
  /** A link the server would refuse. The view must not draw it as a link. */
  unsafe: [
    {
      t: "p",
      c: [{
        t: "link",
        href: "javascript:alert(1)",
        c: [{ t: "text", v: "the unsafe link" }],
      }],
    },
  ],
  long:
    "A very long message about where the hider might be, written by someone who types without stopping and keeps going well past the width of a phone so that the bubble has to wrap onto many lines, and then a very-long-unbroken-word-" +
    "x".repeat(60),
  rtl: "مرحبا، هل أنتم قريبون من المحطة؟",
  short: "On my way",
} as const satisfies Record<string, string | readonly RichBlock[]>;

/** A short conversation that shows every kind of item. */
export function storyFeed(): FeedItem[] {
  const [me, ana, ben, hider] = storyAuthors() as [
    FeedAuthor,
    FeedAuthor,
    FeedAuthor,
    FeedAuthor,
  ];
  const t0 = fixtureEpoch();
  const at = (minutes: number) => t0.add({ minutes });
  const text = (
    id: string,
    author: FeedAuthor,
    minutes: number,
    content: string,
    extra: Partial<MessageItem> = {},
  ): MessageItem => ({
    type: "message",
    id,
    at: at(minutes),
    author,
    own: author.id === me.id,
    content: { kind: "text", blocks: plainBlocks(content) },
    ...extra,
  });
  return [
    { type: "system", id: "s1", at: at(0), event: "runStarted" },
    text("m1", ana, 1, CHAT.hello),
    text("m2", ana, 1, CHAT.short),
    text("m3", me, 2, CHAT.short, {
      reactions: [{ emoji: "\u{1F44D}", count: 2, own: false }, {
        emoji: "\u{1F525}",
        count: 1,
        own: true,
      }],
    }),
    {
      type: "message",
      id: "m4",
      at: at(3),
      author: ben,
      own: false,
      content: { kind: "text", blocks: CHAT.markdown },
      edited: true,
      replyTo: {
        id: "m3",
        author: userText(me.name.userText),
        excerpt: userText(CHAT.short),
      },
    },
    {
      type: "message",
      id: "m5",
      at: at(4),
      author: ana,
      own: false,
      content: {
        kind: "media",
        items: storyMedia(3),
        caption: plainBlocks(CHAT.short),
      },
    },
    {
      type: "message",
      id: "m6",
      at: at(5),
      author: ben,
      own: false,
      content: {
        kind: "voice",
        duration: seconds(42),
        waveform: storyPeaks(),
        src: "fake://voice",
        ready: true,
      },
    },
    {
      type: "message",
      id: "m7",
      at: at(6),
      author: me,
      own: true,
      content: {
        kind: "location",
        label: userText(CHAT.short),
        accuracy: 12,
        staticMap: storyStaticMap(),
      },
    },
    { type: "system", id: "s2", at: at(7), event: "hidingEnded" },
    {
      type: "card",
      id: "c1",
      at: at(8),
      kind: "question",
      title: feedMessages.card.title,
      summary: feedMessages.card.summary,
      detail: feedMessages.card.detail,
    },
    { type: "unread", id: "u1", count: 2 },
    text("m8", hider, 9, CHAT.rtl),
    text("m9", me, 10, CHAT.hello, {
      delivery: { state: "queued", queuedAt: at(10) },
    }),
  ];
}

/**
 * A feed over several days, in the fixture zone, seen at `storyDaysNow()`:
 * last year, earlier this week, yesterday up to a minute before midnight,
 * then the "new messages" line and the catch-up card right after midnight,
 * where the "Today" pill goes above both.
 */
export function storyDays(): FeedItem[] {
  const [me, ana, ben] = storyAuthors() as [
    FeedAuthor,
    FeedAuthor,
    FeedAuthor,
  ];
  const at = (iso: string) =>
    Temporal.ZonedDateTime.from(`${iso}[${FIXTURE_TIME_ZONE}]`).toInstant();
  const text = (
    id: string,
    author: FeedAuthor,
    when: string,
    content: string,
  ): MessageItem => ({
    type: "message",
    id,
    at: at(when),
    author,
    own: author.id === me.id,
    content: { kind: "text", blocks: plainBlocks(content) },
  });
  return [
    text("d1", ana, "2025-12-31T23:40", CHAT.short),
    text("d2", ana, "2026-01-01T00:05", CHAT.hello),
    {
      type: "system",
      id: "d3",
      at: at("2026-06-10T09:00"),
      event: "runStarted",
    },
    text("d4", ben, "2026-06-10T09:12", CHAT.short),
    text("d5", me, "2026-06-12T18:30", CHAT.hello),
    text("d6", ana, "2026-06-12T23:59", CHAT.short),
    { type: "unread", id: "d7", count: 3 },
    {
      type: "system",
      id: "d8",
      at: at("2026-06-13T00:01"),
      event: "runStarted",
      variant: "catchUp",
      away: Temporal.Duration.from({ hours: 7 }),
      counts: [{ kind: "messages", count: 3, targetId: "d9" }],
    },
    text("d9", ana, "2026-06-13T00:01", CHAT.short),
    text("d10", ben, "2026-06-13T07:45", CHAT.hello),
    text("d11", me, "2026-06-13T08:30", CHAT.short),
  ];
}

/** When `storyDays` is seen: the morning of the fixture day. */
export function storyDaysNow(): Temporal.Instant {
  return Temporal.ZonedDateTime.from(
    `2026-06-13T09:00[${FIXTURE_TIME_ZONE}]`,
  ).toInstant();
}

/** A page of earlier messages for the "load older" story. */
export function storyOlder(page: number): FeedItem[] {
  const [, ana, ben] = storyAuthors() as [FeedAuthor, FeedAuthor, FeedAuthor];
  const t0 = fixtureEpoch().subtract({ hours: page });
  return Array.from({ length: 12 }, (_, i): FeedItem => ({
    type: "message",
    id: `older-${page}-${i}`,
    at: t0.add({ minutes: i }),
    author: i % 3 === 0 ? ben : ana,
    own: false,
    content: {
      kind: "text",
      blocks: plainBlocks(`${CHAT.short} ${page}.${i + 1}`),
    },
  }));
}
