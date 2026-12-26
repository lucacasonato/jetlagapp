<!--
  A row of cards that is a carousel on a phone (04 §5.9.6, §5.9.7). At a
  narrow width it shows one full-size card at a time with its neighbours
  peeking: the row snaps as it is swiped, page dots and a count say where you
  are, and the arrow keys, Home and End move between cards. At a wide width it
  is a wrapping row and the pager is gone. "Narrow" is the width of this
  element, not of the window, so a phone frame in a wide window behaves like a
  phone.

  The cards are the caller's: `slide` draws the card at an index and is told
  whether the row is a carousel, so it can pick the size. A card that is not
  the focused one is brought to the middle by a tap, and only the next tap
  reaches the card, so a card is chosen after it has been read.

  For assistive technology it is a group named `label`, each card a group
  "Card 2 of 5". Every card stays in the reading order. The dots are buttons.

  With a mouse (a device that hovers and has a fine pointer) a previous and a
  next button sit beside the card in the middle and move one card at a time.
  They are hidden at the first and last card and never drawn on a touch screen.

  A carousel can run to the screen edges: set `--carousel-bleed` on a parent
  to the width of the gutter it sits in.

  A carousel can also be told how tall its cards may be: set
  `--carousel-max-height` on a parent to a length (for example
  `min(28rem, 55svh)`). The cards keep their width and the text size shrinks
  (down to 62%) until the tallest card fits, so every card is the same height
  and the pager and actions stay on the screen. Without it the cards take the
  height their text needs.
-->
<script lang="ts">
  import { type Snippet, tick } from "svelte";
  import IconButton from "../actions/IconButton.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import { getOptionalThemeContext } from "../context/theme.ts";
  import Pressable from "../foundations/Pressable.svelte";
  import Text from "../foundations/Text.svelte";
  import { reducedMotion } from "../internal/motion.ts";
  import type { TextContent } from "../msg.ts";

  interface Props {
    count: number;
    /** Names the group, for example "Cards drawn". */
    label: TextContent;
    /** `auto` follows the width of the element. */
    mode?: "auto" | "carousel" | "row";
    /** The index of the card in the middle. */
    active?: number;
    /** Draws the card at an index. The flag says whether this is a carousel. */
    slide: Snippet<[number, boolean]>;
    /**
     * Under the pager: what acts on the card in the middle (its actions), so
     * the cards themselves hold no buttons that peek in from the side.
     */
    footer?: Snippet<[number, boolean]> | undefined;
  }

  let {
    count,
    label,
    mode = "auto",
    active = $bindable(0),
    slide,
    footer,
  }: Props = $props();

  /** More cards than this and the dots would not fit a phone: only the count shows. */
  const MAX_DOTS = 7;
  const MIN_SCALE = 0.62;
  /** Narrower than this the neighbours peek too close for the buttons: swipe and the dots do it. */
  const ARROWS_REM = 26;
  /** Below this width, in rem, the row is a carousel. */
  const WIDE_REM = 40;

  const messages = getMessagesContext();
  const theme = getOptionalThemeContext();

  let width = $state(0);
  let remPixels = $state(16);
  let track = $state<HTMLElement>();
  let previousButton = $state<HTMLButtonElement>();
  let nextButton = $state<HTMLButtonElement>();
  let frame = 0;
  let stage = $state<HTMLElement>();
  /** Text size of the cards, 1 down to MIN_SCALE, so the tallest fits the limit. */
  let scale = $state(1);
  /** The text still does not fit at the smallest size: the cards scroll their text. */
  let capped = $state(false);
  let probe = $state<HTMLElement>();

  const carousel = $derived(
    mode === "carousel" || (mode === "auto" && width < WIDE_REM * remPixels),
  );
  const rtl = $derived(messages.dir === "rtl");

  $effect(() => {
    remPixels = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  });

  function slides(): HTMLElement[] {
    return track === undefined ? [] : Array.from(track.querySelectorAll<HTMLElement>(":scope > .slide"));
  }

  /** The card nearest to the middle of the row. */
  function nearest(): number {
    if (track === undefined) return 0;
    const bounds = track.getBoundingClientRect();
    const middle = bounds.left + bounds.width / 2;
    let best = 0;
    let distance = Infinity;
    slides().forEach((element, index) => {
      const box = element.getBoundingClientRect();
      const gap = Math.abs(box.left + box.width / 2 - middle);
      if (gap < distance) {
        distance = gap;
        best = index;
      }
    });
    return best;
  }

  function onScroll(): void {
    if (frame !== 0) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (carousel) active = nearest();
    });
  }

  function goTo(index: number, instant = false): void {
    const target = slides()[Math.min(Math.max(index, 0), count - 1)];
    if (target === undefined) return;
    const calm = instant || reducedMotion(theme?.motion ?? "system");
    target.scrollIntoView({ behavior: calm ? "instant" : "smooth", inline: "center", block: "nearest" });
  }

  function onKeydown(event: KeyboardEvent): void {
    if (!carousel || event.altKey || event.ctrlKey || event.metaKey) return;
    let next: number | undefined;
    if (event.key === "ArrowRight") next = active + (rtl ? -1 : 1);
    else if (event.key === "ArrowLeft") next = active + (rtl ? 1 : -1);
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = count - 1;
    if (next === undefined) return;
    event.preventDefault();
    next = Math.min(Math.max(next, 0), count - 1);
    // Focus follows only when it was on a card.
    const inside = track !== undefined && track.contains(document.activeElement) && document.activeElement !== track;
    goTo(next);
    active = next;
    if (inside) {
      slides()[next]?.querySelector<HTMLElement>("button:not([disabled]), a[href], [tabindex]:not([tabindex='-1'])")?.focus({ preventScroll: true });
    }
  }

  /** The previous and next buttons: one card, and focus stays on a button that is still there. */
  async function step(delta: -1 | 1): Promise<void> {
    const target = Math.min(Math.max(active + delta, 0), count - 1);
    const own = delta < 0 ? previousButton : nextButton;
    const other = delta < 0 ? nextButton : previousButton;
    const keepFocus = own !== undefined && document.activeElement === own;
    goTo(target);
    active = target;
    // The button hides at the end of the row: hand focus to the other one.
    if (keepFocus && (delta < 0 ? target === 0 : target === count - 1)) {
      await tick();
      other?.focus({ preventScroll: true });
    }
  }

  // A click or touch on a card that is not in the middle brings it there. A
  // key press that clicks (detail 0) goes through.
  function onClickCapture(event: MouseEvent, index: number): void {
    if (!carousel || index === active || event.detail === 0) return;
    event.preventDefault();
    event.stopPropagation();
    goTo(index);
  }

  // A carousel that opens on a later card, and one whose cards change.
  $effect(() => {
    if (carousel && track !== undefined && count > 0) {
      if (active >= count) active = count - 1;
      if (nearest() !== active) goTo(active, true);
    }
  });

  // Fit the cards to --carousel-max-height. The size is looked for by
  // measuring the tallest card, a few times, since text does not shrink in
  // step with its size.
  let fitting = 0;
  async function fit(): Promise<void> {
    const run = ++fitting;
    if (probe === undefined) return;
    const limit = carousel ? probe.getBoundingClientRect().height : 0;
    capped = false;
    for (const slide of slides()) slide.removeAttribute("data-scrolls");
    if (limit <= 0) {
      scale = 1;
      return;
    }
    let next = 1;
    for (let round = 0; round < 5; round++) {
      scale = next;
      await tick();
      if (run !== fitting) return;
      const tallest = Math.max(0, ...slides().map((slide) => slide.getBoundingClientRect().height));
      if (tallest <= limit + 1) return;
      if (next <= MIN_SCALE) {
        // The text does not fit even at the smallest size: the cards keep the
        // limit and the text scrolls inside them.
        capped = true;
        await tick();
        if (run === fitting) markScrolling();
        return;
      }
      next = Math.max(MIN_SCALE, next * (limit / tallest) * 0.98);
    }
    scale = next;
    capped = next <= MIN_SCALE;
    await tick();
    if (run === fitting) markScrolling();
  }

  /** Only a card whose text overflows its frame gets the fade at the cut edge. */
  function markScrolling(): void {
    for (const slide of slides()) {
      const face = slide.querySelector<HTMLElement>(".face");
      slide.toggleAttribute("data-scrolls", capped && face !== null && face.scrollHeight > face.clientHeight + 1);
    }
  }

  $effect(() => {
    void width;
    void count;
    void stage;
    void fit();
  });

  const position = $derived<TextContent>({
    key: "game.carousel.position",
    params: { index: active + 1, count },
  });
</script>

<!-- A row that scrolls has to be reachable with the keyboard. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
  class="carousel"
  role="group"
  aria-roledescription={carousel ? messages.resolve({ key: "game.carousel.roledescription" }) : undefined}
  aria-label={messages.resolve(label)}
  data-mode={carousel ? "carousel" : "row"}
  bind:clientWidth={width}
  onkeydown={onKeydown}
>
  <div class="stage" bind:this={stage} data-capped={capped || undefined} style:--card-scale={scale === 1 ? undefined : scale}>
    <span class="probe" bind:this={probe} aria-hidden="true"></span>
    {#if carousel && count > 1 && width >= ARROWS_REM * remPixels}
      <div class="arrows">
        <span class="arrow" data-dir="previous" data-hidden={active <= 0 ? "" : undefined}>
          <IconButton
            bind:element={previousButton}
            icon="ui.chevronRight"
            label={{ key: "game.carousel.previous" }}
            onPress={() => void step(-1)}
          />
        </span>
        <span class="arrow" data-dir="next" data-hidden={active >= count - 1 ? "" : undefined}>
          <IconButton
            bind:element={nextButton}
            icon="ui.chevronRight"
            label={{ key: "game.carousel.next" }}
            onPress={() => void step(1)}
          />
        </span>
      </div>
    {/if}
    <div class="track" bind:this={track} onscroll={onScroll} tabindex={carousel ? 0 : undefined}>
      {#each Array.from({ length: count }, (_, index) => index) as index (index)}
        <div
          class="slide"
          role={carousel ? "group" : undefined}
          aria-roledescription={carousel ? messages.resolve({ key: "game.carousel.slideRoledescription" }) : undefined}
          aria-label={carousel ? messages.resolve({ key: "game.carousel.slide", params: { index: index + 1, count } }) : undefined}
          data-active={carousel && index === active ? "" : undefined}
          onclickcapture={(event) => onClickCapture(event, index)}
        >
          {@render slide(index, carousel)}
        </div>
      {/each}
    </div>
  </div>

  {#if carousel && count > 1}
    <div class="pager">
      <span class="dots">
        {#each Array.from({ length: count <= MAX_DOTS ? count : 0 }, (_, index) => index) as index (index)}
          <Pressable
            label={{ key: "game.carousel.dot", params: { index: index + 1, count } }}
            current={index === active ? "page" : undefined}
            hitSlop="none"
            radius="pill"
            onPress={() => {
              goTo(index);
              active = index;
            }}
          >
            <span class="dot"><span class="pip" data-active={index === active ? "" : undefined}></span></span>
          </Pressable>
        {/each}
      </span>
      <!-- The count only when there are too many cards for dots. -->
      {#if count > MAX_DOTS}
        <span class="position" aria-hidden="true"><Text msg={position} role="callout" tone="secondary" numeric /></span>
      {/if}
    </div>
  {/if}
  {#if footer !== undefined}
    <div class="footer">{@render footer(active, carousel)}</div>
  {/if}
</div>

<style>
  .carousel {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    box-sizing: border-box;
    inline-size: 100%;
    container-type: inline-size;
  }

  .track {
    display: flex;
    box-sizing: border-box;
    gap: var(--wp-space-300);
    /* Room above for a card lifted while it turns: the row clips. */
    padding-block: var(--wp-space-500) var(--wp-space-300);
  }

  /* A row of cards: they wrap. */
  .carousel[data-mode="row"] .track {
    flex-wrap: wrap;
    align-items: flex-start;
    padding-inline: var(--wp-space-200);
  }

  /* A carousel runs to the edges of the screen: the caller says how wide its gutter is. */
  .carousel[data-mode="carousel"] {
    inline-size: calc(100% + 2 * var(--carousel-bleed, 0px));
    margin-inline: calc(var(--carousel-bleed, 0px) * -1);
  }

  /* A carousel: one card in the middle, the neighbours peek. */
  /* Every card in the carousel is as tall as the tallest, like a deck: the
     pager stays right under the card in the middle. */
  .carousel[data-mode="carousel"] .stage {
    /* A card is 5:7, so a height limit also limits the width. */
    --slide: min(76cqi, 20rem, calc(var(--carousel-max-height, 99rem) / 1.4));
  }

  /* A selected card's shadow is 18 px down and 40 px wide: room below the
     cards, taken back from the gap, so the clipped row shows no grey band. */
  .carousel[data-mode="carousel"] .stage {
    margin-block-end: calc(var(--wp-space-600) * -1);
  }

  .carousel[data-mode="carousel"] .pager {
    position: relative;
    z-index: 1;
  }

  .carousel[data-mode="carousel"] .track {
    padding-block-end: calc(var(--wp-space-300) + var(--wp-space-600));
    align-items: stretch;
    overflow-x: auto;
    overscroll-behavior-x: contain;
    scroll-snap-type: x mandatory;
    scrollbar-width: none;
    padding-inline: calc((100cqi - var(--slide)) / 2);
  }

  .carousel[data-mode="carousel"] .slide > :global(*) {
    flex: 1 1 auto;
  }

  /* A card whose text does not fit at the smallest size keeps the height
     limit; its text scrolls inside the face, fading at the cut edge. */
  .stage[data-capped] .slide {
    max-block-size: var(--carousel-max-height);
  }

  .stage[data-capped] .slide :global(.card),
  .stage[data-capped] .slide :global(.card > .pressable),
  .stage[data-capped] .slide :global(.card > .static) {
    min-block-size: 0;
  }

  .stage[data-capped] .slide :global(.face) {
    min-block-size: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-width: none;
  }

  .stage[data-capped] .slide:global([data-scrolls]) :global(.face) {
    mask-image: linear-gradient(to bottom, CanvasText calc(100% - 1.75rem), transparent);
  }

  .carousel[data-mode="carousel"] .track::-webkit-scrollbar {
    display: none;
  }

  .carousel[data-mode="carousel"] .track:focus-visible {
    outline: var(--wp-border-frame-card) solid var(--wp-sys-focus-ring);
    outline-offset: calc(var(--wp-border-frame-card) * -1);
  }

  .carousel[data-mode="carousel"] .slide {
    display: flex;
    flex: 0 0 var(--slide);
    flex-direction: column;
    min-inline-size: 0;
    scroll-snap-align: center;
    scroll-snap-stop: always;
  }

  /* A card that is not in the middle is set back a little, with a filter, which keeps the text contrast the page was designed for. */
  .carousel[data-mode="carousel"] .slide:not([data-active]) {
    filter: brightness(0.9);
  }

  .carousel[data-mode="carousel"] .slide {
    transition: filter var(--wp-motion-duration-base) var(--wp-motion-easing-standard);
  }

  /* The row runs to the screen edges; what is under it keeps the gutter. */
  .carousel[data-mode="carousel"] .footer {
    padding-inline: var(--carousel-bleed, 0px);
  }

  .stage {
    position: relative;
  }

  /* Measures --carousel-max-height, which may be a length or unset (zero). */
  .probe {
    position: absolute;
    inset-block-start: 0;
    inline-size: 0;
    block-size: var(--carousel-max-height, 0px);
    pointer-events: none;
    visibility: hidden;
  }

  /* Previous and next, for a mouse. The layer has the box of the track, so the
     buttons sit on the middle of the cards, and it lets the pointer through. */
  .arrows {
    display: none;
  }

  @media (hover: hover) and (pointer: fine) {
    .carousel[data-mode="carousel"] .arrows {
      --wp-size-target-min: 2.25rem;
      position: absolute;
      inset: 0;
      z-index: 1;
      display: flex;
      align-items: center;
      justify-content: space-between;
      box-sizing: border-box;
      padding-block: var(--wp-space-500) calc(var(--wp-space-300) + var(--wp-space-600));
      /* Next to the card in the middle, over the edge of the neighbour that
         peeks, but never off the row. */
      padding-inline: max(
        var(--wp-space-100),
        calc((100cqi - var(--slide)) / 2 - var(--wp-size-target-min) - var(--wp-space-200))
      );
      pointer-events: none;
    }
  }

  .arrow {
    display: inline-flex;
    pointer-events: auto;
    transition:
      opacity var(--wp-motion-duration-fast) var(--wp-motion-easing-standard),
      visibility 0s linear;
  }

  /* Gone at the ends, and out of the tab order, but still taking its place. */
  .arrow[data-hidden] {
    visibility: hidden;
    opacity: 0;
    pointer-events: none;
    transition:
      opacity var(--wp-motion-duration-fast) var(--wp-motion-easing-standard),
      visibility 0s linear var(--wp-motion-duration-fast);
  }

  /* One chevron for both: the previous one is turned round. It is mirrored
     again in right-to-left text, so it still points away from the next. */
  .arrow[data-dir="previous"] :global(.icon) {
    scale: -1 1;
  }

  .arrow :global(.wp-icon-button) {
    --wp-button-bg: var(--wp-sys-surface-raised);
    --wp-button-fg: var(--wp-sys-text-primary);
    box-shadow: var(--wp-elevation-2-shadow);
  }

  /* The name is on the button for assistive technology; a tooltip at the
     edge of the row would be cut off. */
  .arrow :global(.tooltip) {
    display: none;
  }

  .pager {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: var(--wp-space-100) var(--wp-space-300);
    min-block-size: 1.75rem;
  }

  .dots {
    --wp-size-target-min: 1rem;
    display: inline-flex;
    align-items: center;
  }

  .dot {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    inline-size: 1rem;
    block-size: 1.5rem;
  }

  /* Page dots as on iOS and Android: small filled dots, the current one in
     the accent, the others faint. The same size on and off, so nothing moves. */
  .pip {
    box-sizing: border-box;
    inline-size: 0.5rem;
    block-size: 0.5rem;
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sys-text-secondary);
    opacity: 0.4;
    transition: opacity var(--wp-motion-duration-fast) var(--wp-motion-easing-standard);
  }

  .pip[data-active] {
    background: var(--wp-accent);
    opacity: 1;
  }

  @media (forced-colors: active) {
    .pip {
      background: CanvasText;
    }

    .pip[data-active] {
      background: Highlight;
    }
  }
</style>
