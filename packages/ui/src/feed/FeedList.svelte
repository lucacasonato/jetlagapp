<!--
  The feed of a channel (04 §5.6, 03 §6): messages, system lines and rich
  cards in order, oldest first, with the newest at the bottom. It fills the
  height its parent gives it and scrolls inside.

  - Virtualised: only the items near the viewport are drawn. Heights are
    measured as items appear and guessed until then, so the list can be long.
  - It stays at the latest while the viewer is there. When the viewer has
    scrolled up, new items do not move the page; a pill says how many came and
    jumps down. The viewer's own message always scrolls into view.
  - Earlier items load when the top is near (`onLoadOlder`) and keep the place
    on screen. `loadingOlder` shows a spinner at the top.
  - An `unread` item is the "new messages" line. The list opens with it a
    quarter of the way down and the first unread message right below it, or at
    the bottom when everything after the line fits on screen (`openingScroll`).
    With no line it opens where `start` says: the viewer's earlier place, or
    the latest.
  - `onViewed` tells the screen the id of the last item the viewer has seen
    (scrolled into view), for the read marker. Nothing counts as seen before
    the list has opened on its place. `onPosition` tells where the viewer is,
    for the next time the list opens. `visit` counts up when the list is shown
    again without being made again (a tab that stays mounted): it opens anew.
  - A day pill ("Today", "Yesterday", "Sat, Dec 27") stands above the first
    item of each calendar day in the viewer's zone, and above the "new
    messages" line when both fall on the same spot. While the viewer scrolls
    through a day, a copy of its pill floats at the top; the next day's pill
    pushes it out.
  Items are `role="article"` in a `role="feed"`, so a screen reader can move
  by message, and day pills are headings. Call `scrollToItem(id)` to jump to
  an item.
-->
<script lang="ts">
  import { tick, untrack } from "svelte";
  import Pressable from "../foundations/Pressable.svelte";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import { getAnnouncer } from "../a11y/announcer.ts";
  import { getClockContext } from "../context/clock.ts";
  import { getMessagesContext } from "../context/messages.ts";
  import Spinner from "../display/Spinner.svelte";
  import { viewerTimeZone } from "../format/formatters.ts";
  import DayPill from "./DayPill.svelte";
  import { dayOf, feedDays } from "./days.ts";
  import EmptyState from "../feedback/EmptyState.svelte";
  import type { Snippet } from "svelte";
  import type { Attachment } from "svelte/attachments";
  import type { FeedActions, FeedItem, FeedPosition, RichCardItem } from "./feed.ts";
  import FeedItemView from "./FeedItemView.svelte";
  import { continuesGroup } from "./grouping.ts";
  import { atBottom, heightOf, openingScroll, prependedCount, visibleWindow } from "./virtual.ts";

  interface Props {
    items: readonly FeedItem[];
    actions?: FeedActions;
    /** More items exist before the first. */
    hasOlder?: boolean;
    loadingOlder?: boolean;
    onLoadOlder?: (() => void) | undefined;
    /** The last item the viewer has seen, as they scroll. */
    onViewed?: ((id: string) => void) | undefined;
    /** Where the viewer is, as they scroll. */
    onPosition?: ((position: FeedPosition) => void) | undefined;
    /** Where to open when there is no "new messages" line. */
    start?: FeedPosition | undefined;
    /** Changes when the list is shown again: it opens anew. */
    visit?: number | undefined;
    /** The card's own view, for the rich cards. */
    card?: Snippet<[RichCardItem]> | undefined;
    /** Names the feed: the channel. */
    label?: string | undefined;
    /** A fixed server time for delivery statuses, for pictures and tests. */
    now?: Temporal.Instant | undefined;
    /** The zone days are counted in. Defaults to the viewer's (the device's). */
    timeZone?: string | undefined;
    /** The level of the day headings in the screen's outline. */
    dayLevel?: 2 | 3 | 4 | 5 | 6;
  }

  const {
    items,
    actions = {},
    hasOlder = false,
    loadingOlder = false,
    onLoadOlder,
    onViewed,
    onPosition,
    start,
    visit,
    card,
    label,
    now,
    timeZone,
    dayLevel = 3,
  }: Props = $props();

  const messages = getMessagesContext();
  const announcer = getAnnouncer();
  const clock = getClockContext();

  const zone = $derived(timeZone ?? viewerTimeZone(messages.formatContext));
  // An ISO date, so the clock's tick every second redraws nothing until the
  // day changes.
  const todayIso = $derived(dayOf(now ?? clock?.now() ?? Temporal.Now.instant(), zone).toString());
  const today = $derived(Temporal.PlainDate.from(todayIso));
  const days = $derived(feedDays(items, zone));

  const ESTIMATE = 72;
  const OVERSCAN = 600;
  /** The most frames the list takes to place itself as heights are measured. */
  const SETTLE_FRAMES = 60;
  /** Within this many pixels of the top, earlier items load. */
  const LOAD_DISTANCE = 240;

  let scroller = $state<HTMLElement>();
  let scrollTop = $state(0);
  let viewport = $state(0);
  let version = $state(0);
  let stuck = $state(true);
  let arrived = $state(0);

  const heights = new Map<string, number>();
  const nodes = new Map<Element, string>();
  let previous: readonly string[] = [];
  let started = false;
  /** The list has opened on its place: what is in view now has been seen. */
  let placed = $state(false);
  /** Counts up to open the list anew. */
  let epoch = $state(0);
  let reported: string | undefined;
  /** Heights were measured since the list last placed itself. */
  let moved = false;
  /** The list is placing itself again as the heights it guessed are measured. */
  let settling = false;
  let shownVisit = untrack(() => visit);

  const keys = $derived(items.map((item) => item.id));
  const view = $derived.by(() => {
    void version;
    return visibleWindow({ keys, heights, estimate: ESTIMATE, scrollTop, viewport, overscan: OVERSCAN });
  });
  // A message after a day pill starts a new run, even from the same author.
  const startsRun = (item: FeedItem | undefined): boolean => item === undefined || days.startsDay.has(item.id);
  const rows = $derived(
    items.slice(view.start, view.end).map((item, i) => {
      const at = view.start + i;
      const next = items[at + 1];
      return {
        item,
        starts: days.startsDay.get(item.id),
        grouped: !startsRun(item) && continuesGroup(items[at - 1], item),
        groupedWithNext: !startsRun(next) && continuesGroup(item, next),
      };
    }),
  );
  const showPill = $derived(!stuck && items.length > 0);

  const observer = typeof ResizeObserver === "undefined"
    ? undefined
    : new ResizeObserver((entries) => {
      let changed = false;
      for (const entry of entries) {
        const key = nodes.get(entry.target);
        if (key === undefined) continue;
        const height = entry.borderBoxSize[0]?.blockSize ?? entry.contentRect.height;
        const old = heights.get(key);
        if (old !== undefined && Math.abs(old - height) < 0.5) continue;
        heights.set(key, height);
        changed = true;
        // An item above the viewport that changed size would push the page.
        if (old !== undefined && scroller !== undefined && !stuck && !settling) {
          const at = keys.indexOf(key);
          const top = heightOf(keys, at, heights, ESTIMATE);
          if (top + old <= scroller.scrollTop) scroller.scrollTop += height - old;
        }
      }
      if (changed) {
        version += 1;
        moved = true;
        if (stuck && !settling) void tick().then(scrollToLatest);
      }
    });

  $effect(() => () => observer?.disconnect());

  const measure = (key: string): Attachment<HTMLElement> => (node) => {
    nodes.set(node, key);
    observer?.observe(node);
    return () => {
      observer?.unobserve(node);
      nodes.delete(node);
    };
  };

  function scrollToLatest(): void {
    if (scroller === undefined) return;
    scroller.scrollTop = scroller.scrollHeight;
  }

  /** Scrolls the item to the top of the list. */
  export function scrollToItem(id: string): void {
    const at = keys.indexOf(id);
    if (at < 0 || scroller === undefined) return;
    scroller.scrollTop = heightOf(keys, at, heights, ESTIMATE);
    stuck = false;
  }

  function jumpToLatest(): void {
    arrived = 0;
    stuck = true;
    scrollToLatest();
  }

  // One request at a time: it is open until the items arrive or the loading ends.
  let requested = false;
  let wasLoading = false;
  function requestOlder(): void {
    if (requested || !hasOlder || loadingOlder) return;
    requested = true;
    onLoadOlder?.();
  }

  // The floating day pill. Its day is the day of the topmost item on screen.
  // It shows while that day's own pill is above the top edge, and the next
  // day's pill pushes it up as it arrives. Read from the drawn items, so it
  // follows measured heights without any sums of its own.
  let floatDay = $state<string | undefined>(undefined);
  let floatShown = $state(false);
  let floatShift = $state(0);
  let floatHeight = $state(0);
  let floatGap = $state(0);
  let floatTop = $state<HTMLElement>();

  function placeFloating(): void {
    const el = scroller;
    if (el === undefined) return;
    const edge = el.getBoundingClientRect().top + floatGap;
    const slots = el.querySelectorAll<HTMLElement>(":scope > [data-day]");
    let current: HTMLElement | undefined;
    let next: HTMLElement | undefined;
    for (const slot of slots) {
      if (current === undefined) {
        if (slot.getBoundingClientRect().bottom > edge) current = slot;
      } else if (slot.dataset["dayStart"] !== undefined) {
        next = slot;
        break;
      }
    }
    const own = current?.querySelector<HTMLElement>("[data-day-pill]");
    // Nothing drawn, or the day's own pill is on screen at the top.
    floatShown = current !== undefined && !(own != null && own.getBoundingClientRect().top >= edge);
    if (current === undefined || !floatShown) return;
    floatDay = current.dataset["day"];
    const pill = next?.querySelector<HTMLElement>("[data-day-pill]");
    const room = pill === undefined || pill === null ? Infinity : pill.getBoundingClientRect().top - edge;
    floatShift = Math.min(0, room - floatHeight - floatGap);
  }

  $effect(() => {
    if (floatTop === undefined) return;
    floatGap = parseFloat(getComputedStyle(floatTop).insetBlockStart) || 0;
  });

  // Place it again whenever what is drawn changes.
  $effect(() => {
    void view;
    void days;
    void loadingOlder;
    void tick().then(placeFloating);
  });

  function onScroll(): void {
    placeFloating();
    const el = scroller;
    if (el === undefined) return;
    scrollTop = el.scrollTop;
    viewport = el.clientHeight;
    stuck = atBottom(el.scrollTop, el.clientHeight, el.scrollHeight);
    if (stuck) arrived = 0;
    if (el.scrollTop < LOAD_DISTANCE) requestOlder();
    if (placed) {
      onPosition?.(positionOf(el));
      report();
    }
  }

  /** The item at the top of the list, and the latest when the viewer is there. */
  function positionOf(el: HTMLElement): FeedPosition {
    if (stuck) return { kind: "latest" };
    const top = el.getBoundingClientRect().top;
    for (const slot of el.querySelectorAll<HTMLElement>(":scope > .slot")) {
      const box = slot.getBoundingClientRect();
      const id = slot.querySelector<HTMLElement>(".item")?.dataset["id"];
      if (id !== undefined && box.bottom > top) return { kind: "item", id, offset: box.top - top };
    }
    return { kind: "latest" };
  }

  /** The last item scrolled into view, or the last item when at the bottom. */
  function lastSeen(el: HTMLElement): string | undefined {
    if (stuck) return items.findLast((item) => item.type !== "unread")?.id;
    const edge = el.getBoundingClientRect().bottom;
    let id: string | undefined;
    for (const node of el.querySelectorAll<HTMLElement>(":scope > .slot .item")) {
      const box = node.getBoundingClientRect();
      // Seen once its end is in view, or when more than half of the list
      // shows it (a message taller than the list can't have its end in view).
      if (box.bottom > edge + 1 && edge - box.top < el.clientHeight / 2) break;
      id = node.dataset["id"];
    }
    return id;
  }

  function report(): void {
    const el = scroller;
    if (el === undefined || !placed) return;
    const id = lastSeen(el);
    if (id === undefined || id === reported) return;
    reported = id;
    onViewed?.(id);
  }

  /** Puts the list where it opens: the unread line, the viewer's place, or the latest. */
  function place(el: HTMLElement): void {
    const unread = items.find((item) => item.type === "unread");
    if (unread !== undefined) {
      const top = heightOf(keys, keys.indexOf(unread.id), heights, ESTIMATE);
      el.scrollTop = openingScroll({ top, scrollHeight: el.scrollHeight, viewport: el.clientHeight });
      stuck = atBottom(el.scrollTop, el.clientHeight, el.scrollHeight);
    } else if (start?.kind === "item" && keys.includes(start.id)) {
      const top = heightOf(keys, keys.indexOf(start.id), heights, ESTIMATE);
      el.scrollTop = Math.max(0, top - start.offset);
      stuck = atBottom(el.scrollTop, el.clientHeight, el.scrollHeight);
    } else {
      scrollToLatest();
      stuck = true;
    }
    scrollTop = el.scrollTop;
  }

  /** Opens the list anew: it places itself again once there are items. */
  function restart(): void {
    heights.clear();
    started = false;
    placed = false;
    reported = undefined;
    epoch = untrack(() => epoch) + 1;
  }

  // Shown again without being made again: open anew.
  $effect(() => {
    if (visit === shownVisit) return;
    shownVisit = visit;
    restart();
  });

  // Open on the unread line, the viewer's place or the latest.
  $effect(() => {
    void epoch;
    const el = scroller;
    if (el === undefined || started || items.length === 0) return;
    started = true;
    viewport = el.clientHeight;
    void tick().then(() => {
      place(el);
      if (el.scrollTop < LOAD_DISTANCE) requestOlder();
      settle(el);
    });
  });

  /**
   * The heights above the place were guessed. Place the list again each time
   * some are measured, until a couple of frames pass with none (or enough
   * frames pass that it is not going to settle), then it has opened.
   */
  function settle(el: HTMLElement): void {
    settling = true;
    moved = false;
    let quiet = 0;
    let frames = 0;
    // Where the list put itself: a different place is the viewer's own scroll.
    let at = el.scrollTop;
    const step = (): void => {
      if (scroller !== el || !started) {
        settling = false;
        return;
      }
      frames += 1;
      const scrolledAway = Math.abs(el.scrollTop - at) > 2;
      if (moved && !scrolledAway) {
        moved = false;
        quiet = 0;
        place(el);
        at = el.scrollTop;
      } else {
        quiet += 1;
      }
      if (scrolledAway || quiet >= 2 || frames >= SETTLE_FRAMES) {
        settling = false;
        placed = true;
        onPosition?.(positionOf(el));
        report();
        return;
      }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  $effect(() => {
    if (wasLoading && !loadingOlder) requested = false;
    wasLoading = loadingOlder;
  });

  // New items at the end or the front.
  $effect(() => {
    const next = keys;
    const before = previous;
    previous = next;
    const el = scroller;
    if (!started || el === undefined || before.length === 0) return;
    const front = prependedCount(before, next);
    if (front > 0) {
      el.scrollTop += heightOf(next, front, heights, ESTIMATE);
      requested = false;
      if (el.scrollTop < LOAD_DISTANCE) requestOlder();
      return;
    }
    if (front < 0) {
      // A different list: start again.
      stuck = true;
      restart();
      return;
    }
    const added = next.length - before.length;
    if (added <= 0) return;
    const last = items.at(-1);
    const own = last?.type === "message" && last.own;
    if (stuck || own) {
      void tick().then(scrollToLatest);
    } else {
      arrived += added;
      announcer?.announce({ key: "feed.list.newMessages", params: { count: arrived } });
    }
  });

  // What the viewer sees as items arrive, once the list has opened.
  $effect(() => {
    void keys;
    void stuck;
    if (placed) void tick().then(report);
  });
</script>

<div class="feed" data-stuck={stuck || undefined}>
  <!-- A scrolling region takes focus, so the keys can scroll it. -->
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div
    bind:this={scroller}
    class="scroller"
    role={items.length > 0 ? "feed" : undefined}
    tabindex={items.length > 0 ? 0 : undefined}
    aria-label={items.length > 0 ? (label ?? messages.resolve({ key: "feed.list.label" })) : undefined}
    aria-busy={loadingOlder || undefined}
    onscroll={onScroll}
  >
    {#if items.length === 0}
      <EmptyState title={{ key: "feed.list.empty" }} />
    {:else}
      {#if loadingOlder}
        <div class="older" role="status">
          <Spinner size="sm" />
          <Text msg={{ key: "feed.list.loadingOlder" }} role="footnote" tone="secondary" />
        </div>
      {/if}
      <div class="space" style:--space={view.before} aria-hidden="true"></div>
      {#each rows as { item, starts, grouped, groupedWithNext }, i (item.id)}
        <div
          class="slot"
          role="article"
          aria-posinset={view.start + i + 1}
          aria-setsize={hasOlder ? -1 : items.length}
          data-day={days.dayOf.get(item.id)}
          data-day-start={starts === undefined ? undefined : ""}
          {@attach measure(item.id)}
        >
          <!-- Inside the article: a feed holds only articles. -->
          {#if starts !== undefined}
            <div class="day">
              <DayPill day={Temporal.PlainDate.from(starts)} {today} level={dayLevel} />
            </div>
          {/if}
          <div
            class="item"
            data-id={item.id}
            data-type={item.type}
            data-grouped={grouped || undefined}
          >
            <FeedItemView
              {item}
              {grouped}
              {groupedWithNext}
              {actions}
              {card}
              {now}
            />
          </div>
        </div>
      {/each}
      <div class="space" style:--space={view.after} aria-hidden="true"></div>
    {/if}
  </div>

  {#if items.length > 0}
    <div
      bind:this={floatTop}
      bind:offsetHeight={floatHeight}
      class="float"
      data-shown={(floatShown && floatDay !== undefined) || undefined}
      style:--shift={floatShift}
    >
      <DayPill day={Temporal.PlainDate.from(floatDay ?? todayIso)} {today} floating />
    </div>
  {/if}

  {#if showPill}
    <div class="pill">
      <Pressable
        onPress={jumpToLatest}
        label={arrived > 0 ? { key: "feed.list.newMessages", params: { count: arrived } } : { key: "feed.list.jumpToLatest" }}
        radius="pill"
      >
        <span class="pill-face" data-new={arrived > 0 || undefined}>
          <Icon name="feed.arrowDown" size="sm" />
          <Text
            msg={arrived > 0 ? { key: "feed.list.newMessages", params: { count: arrived } } : { key: "feed.list.jumpToLatest" }}
            role="label"
            tone="inherit"
          />
        </span>
      </Pressable>
    </div>
  {/if}
</div>

<style>
  .feed {
    position: relative;
    display: flex;
    flex-direction: column;
    block-size: 100%;
    min-block-size: 0;
  }

  .scroller {
    flex: 1;
    box-sizing: border-box;
    min-block-size: 0;
    padding-inline: var(--wp-space-300);
    overflow-y: auto;
    overflow-anchor: none;
    overscroll-behavior: contain;
    background: var(--wp-sys-surface-base);
  }

  .scroller:focus-visible {
    outline: var(--wp-focus-width) solid var(--wp-sys-focus-ring);
    outline-offset: calc(var(--wp-focus-width) * -1);
  }

  .space {
    block-size: calc(var(--space) * 1px);
  }

  /* A run of messages from one author sits 2 pt apart; a new run gets more. */
  .item {
    padding-block: var(--wp-space-100) var(--wp-space-050);
    min-inline-size: 0;
  }

  .item[data-grouped] {
    padding-block-start: 0;
  }

  .item[data-type="system"],
  .item[data-type="unread"] {
    padding-block: var(--wp-space-200);
  }

  .item[data-type="card"] {
    padding-block: var(--wp-space-200);
  }

  .day {
    padding-block: var(--wp-space-300) var(--wp-space-100);
  }

  /* The day pill that floats at the top. It never takes a press. */
  .float {
    position: absolute;
    inset-block-start: var(--wp-space-200);
    inset-inline: var(--wp-space-300);
    display: flex;
    justify-content: center;
    visibility: hidden;
    pointer-events: none;
    transform: translateY(calc(var(--shift) * 1px));
  }

  .float[data-shown] {
    visibility: visible;
  }

  .older {
    display: flex;
    gap: var(--wp-space-200);
    align-items: center;
    justify-content: center;
    padding: var(--wp-space-300);
  }

  .pill {
    position: absolute;
    inset-block-end: var(--wp-space-300);
    inset-inline: 0;
    display: flex;
    justify-content: center;
    pointer-events: none;
  }

  .pill :global(.pressable) {
    pointer-events: auto;
  }

  .pill-face {
    display: inline-flex;
    gap: var(--wp-space-100);
    align-items: center;
    padding: var(--wp-space-200) var(--wp-space-400);
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sys-surface-inverse);
    color: var(--wp-sys-text-inverse);
    box-shadow: var(--wp-elevation-2-shadow);
  }

  .pill-face[data-new] {
    background: var(--wp-accent-solid);
    color: var(--wp-on-accent-solid);
  }
</style>
