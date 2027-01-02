<!--
  Search in a layer of its own (04 §5.2, §5.3): a field at the top and the
  rows under it as the one list that scrolls. A page never holds a list of
  results: it shows a field-looking button (`SearchTrigger`) that opens this.

  A view: the query and the rows come in, and the query, a pick, a submit
  and a close go out. The caller's controller filters. With an empty query
  it shows the `suggestions` (recent or nearby), else the `results`.

  The field takes the focus when it opens. The arrow keys move through the
  rows, Enter picks the active one (or submits the query when none is and
  `onSubmit` is set), and Escape, the Android back button, Cancel or the
  back arrow close it. A pick closes it too. Focus is held inside and goes
  back to what opened it. A screen reader hears a dialog named `label`, the
  field as a combobox, and how many results there are as they change.

  Narrow windows (under the medium breakpoint, where the app's panels start):
  it fills the screen and the navigation gives way.
  iOS: the search controller. The field moves up into the top bar, with
  Cancel at the trailing edge.
  Android: the Material 3 search view. A back arrow, the field with no
  border, and a divider over the results.
  Web: the same shape as Android, with an outlined field.
  Wide windows: a dialog near the top of the window, as wide as a reading
  column, with the list under the field. The page stays in view behind a
  scrim: a full-screen list on a desktop window is rows too long to read
  across. iOS keeps Cancel; the others have a close button.

  The list pads its end by the keyboard (`--wp-keyboard-inset`, from the
  shell or measured here from the visual viewport), so its last rows scroll
  above it. On a touch screen a drag of the list puts the keyboard away.
-->
<script lang="ts">
  import { themes } from "@jetlag/tokens";
  import { untrack } from "svelte";
  import { MediaQuery } from "svelte/reactivity";
  import ButtonFace from "../actions/ButtonFace.svelte";
  import IconButton from "../actions/IconButton.svelte";
  import VisuallyHidden from "../a11y/VisuallyHidden.svelte";
  import { controlRef } from "../context/control-messages.ts";
  import { useHaptics } from "../context/haptics.ts";
  import { useLook } from "../context/look.ts";
  import { getMessagesContext } from "../context/messages.ts";
  import Spinner from "../display/Spinner.svelte";
  import Icon from "../foundations/Icon.svelte";
  import Pressable from "../foundations/Pressable.svelte";
  import StateLayer from "../foundations/StateLayer.svelte";
  import Text from "../foundations/Text.svelte";
  import { moveActive, optionId } from "../inputs/combobox.ts";
  import ControlGlyph from "../inputs/ControlGlyph.svelte";
  import {
    type SearchItem,
    type SearchSection,
    type SearchStatus,
    sectionItems,
  } from "../inputs/search.ts";
  import type { TextContent } from "../msg.ts";
  import { getFullScreenOverlays } from "../nav/full-screen.ts";
  import { watchKeyboardInset } from "../nav/keyboard.ts";
  import { restoreFocus } from "./focus.ts";
  import { focusOrigin, releasePrimers } from "./keyboard-primer.ts";
  import Overlay from "./Overlay.svelte";

  interface Props {
    open?: boolean;
    /** Names the dialog and the field. */
    label: TextContent;
    placeholder?: TextContent | undefined;
    query: string;
    onQuery: (query: string) => void;
    /** Shown while the query is empty: recent or nearby rows. */
    suggestions?: readonly SearchSection[];
    /** The rows that match the query. */
    results?: readonly SearchItem[];
    /** Under the last result: that more match than are listed. */
    more?: TextContent | undefined;
    status?: SearchStatus;
    /**
     * When the query has no results. Default "No matches", except for a
     * search that runs on request (`onSubmit`): there it shows only when set,
     * as nothing was looked up yet.
     */
    empty?: TextContent | undefined;
    /** When the query is empty and there are no suggestions. */
    hint?: TextContent | undefined;
    /** What went wrong, with `status: "error"`. */
    error?: TextContent | undefined;
    onRetry?: (() => void) | undefined;
    /** Enter with no active row: for a search that runs on request. */
    onSubmit?: ((query: string) => void) | undefined;
    /** With `onSubmit`: a row over the results that runs it ("Search for …"). */
    submitLabel?: TextContent | undefined;
    onPick: (id: string) => void;
    /** Closed without a pick. */
    onClose?: (() => void) | undefined;
  }

  let {
    open = $bindable(false),
    label,
    placeholder,
    query,
    onQuery,
    suggestions = [],
    results = [],
    more,
    status = "ready",
    empty,
    hint,
    error,
    onRetry,
    onSubmit,
    submitLabel,
    onPick,
    onClose,
  }: Props = $props();

  const look = useLook();
  const messages = getMessagesContext();
  const haptics = useHaptics();
  const baseId = $props.id();
  const listId = `${baseId}-list`;

  // The app's panel breakpoint: from here the window has room for a dialog.
  const wideQuery = new MediaQuery(
    `(min-width: ${themes.light.layout.breakpoint.medium}px)`,
    false,
  );
  const wide = $derived(wideQuery.current);

  const typed = $derived(query.trim() !== "");
  const sections = $derived<readonly SearchSection[]>(
    typed ? [{ id: "results", items: results }] : suggestions,
  );
  const items = $derived(sectionItems(sections));
  // Where each section's rows start in `items`.
  const offsets = $derived(
    sections.map((_, i) =>
      sections.slice(0, i).reduce((n, section) => n + section.items.length, 0)
    ),
  );
  const showRows = $derived(status === "ready" && items.length > 0);

  let input = $state<HTMLInputElement>();
  let active = $state(-1);

  // A new query or new rows: nothing is active.
  $effect(() => {
    void query;
    void items;
    active = -1;
  });

  // The active row stays in view as the arrows move.
  $effect(() => {
    if (active < 0) return;
    document.getElementById(optionId(listId, active))?.scrollIntoView({
      block: "nearest",
    });
  });

  // Where focus goes back to. It is taken before the layer mounts and moves
  // the focus in; the layer itself gives nothing back, as what had the focus
  // may be the field that held the keyboard open (`keyboard-primer.ts`).
  let origin: HTMLElement | null = null;
  $effect.pre(() => {
    if (!open) return;
    untrack(() => {
      origin = focusOrigin(document.activeElement);
    });
    return () => {
      const target = origin;
      origin = null;
      // After the layer has let go of the page (the page stops being inert),
      // which some engines finish a frame later.
      const attempt = (left: number): void => {
        restoreFocus(target);
        if (left > 0 && target !== null && document.activeElement !== target) {
          requestAnimationFrame(() => attempt(left - 1));
        }
      };
      queueMicrotask(() => attempt(3));
    };
  });

  // The primed field goes once this one has the focus.
  function focused(): void {
    releasePrimers();
  }

  // Full screen: the navigation gives way, as under a takeover.
  const fullScreen = getFullScreenOverlays();
  $effect(() => {
    if (fullScreen === undefined || !open || wide) return;
    return fullScreen.register();
  });

  // The keyboard's height, where the page measures it. The shells set
  // `--wp-keyboard-inset` on the root themselves.
  let keyboard = $state<number | undefined>(undefined);
  $effect(() => {
    if (!open) return;
    const stop = watchKeyboardInset((inset) => (keyboard = inset));
    return () => {
      stop();
      keyboard = undefined;
    };
  });

  function close(): void {
    if (!open) return;
    open = false;
    onClose?.();
  }

  function pick(item: SearchItem): void {
    if (item.disabled === true) return;
    haptics.selection();
    open = false;
    onPick(item.id);
  }

  function keydown(event: KeyboardEvent): void {
    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp":
        if (!showRows) return;
        event.preventDefault();
        active = moveActive(active, items.length, event.key);
        break;
      case "Enter": {
        event.preventDefault();
        const chosen = showRows ? items[active] : undefined;
        if (chosen !== undefined) pick(chosen);
        else if (onSubmit !== undefined && typed) onSubmit(query);
        break;
      }
    }
  }

  function clear(): void {
    onQuery("");
    input?.focus();
  }

  // A drag of the list on a touch screen puts the keyboard away, to show
  // more rows, as the platforms' own search does.
  function dragged(): void {
    if (input !== undefined && document.activeElement === input) input.blur();
  }

  const leading = $derived(!wide && look.value !== "ios");
  const cancel = $derived(look.value === "ios");
  const countText = $derived(
    typed && status === "ready"
      ? controlRef("searchCount", { count: results.length })
      : undefined,
  );
</script>

{#snippet row(item: SearchItem, index: number)}
  <!-- The field has the focus and drives the list with the keyboard. -->
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <li
    id={optionId(listId, index)}
    class="row"
    role="option"
    data-look={look.value}
    data-value={item.id}
    aria-selected={item.selected === true}
    aria-disabled={item.disabled || undefined}
    data-active={index === active || undefined}
    onpointerdown={(event) => {
      // A mouse press keeps the focus in the field; a touch may blur it.
      if (event.pointerType === "mouse") event.preventDefault();
    }}
    onclick={() => pick(item)}
  >
    <StateLayer look={look.value} ios="highlight" inert={item.disabled === true} />
    {#if item.icon !== undefined}
      <span class="lead"><Icon name={item.icon} size="md" /></span>
    {/if}
    <span class="text">
      <Text msg={item.label} role="body" tone="inherit" maxLines={2} />
      {#if item.detail !== undefined}
        <Text msg={item.detail} role="footnote" tone="secondary" maxLines={1} />
      {/if}
    </span>
    {#if item.trailing !== undefined}
      <span class="trailing"><Text msg={item.trailing} role="footnote" tone="secondary" numeric /></span>
    {/if}
    {#if item.selected === true}
      <span class="check"><ControlGlyph name="check" /></span>
    {/if}
  </li>
{/snippet}

<Overlay {open} modal returnFocus={false} onEscape={close}>
  {#snippet content(state)}
    <!-- The scrim is a pointer shortcut. Escape, Cancel and back are the other ways out. -->
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div
      class="frame"
      data-look={look.value}
      data-wide={wide || undefined}
      data-state={state.closing ? "closing" : "open"}
      data-keyboard-measured={keyboard !== undefined || undefined}
      style:--keyboard-measured={keyboard}
      onclick={(event) => wide && event.target === event.currentTarget && close()}
    >
      <div
        class="panel"
        role="dialog"
        aria-modal="true"
        aria-label={messages.resolve(label)}
        data-overlay-panel
        data-testid="search-overlay"
        tabindex="-1"
      >
        <div class="bar">
          {#if leading}
            <span class="back">
              <Pressable label={controlRef("back")} radius="pill" onPress={close}>
                <span class="glyph-box"><ControlGlyph name="arrowBack" /></span>
              </Pressable>
            </span>
          {/if}
          <div class="field">
            {#if !leading}
              <span class="glyph-box magnifier"><ControlGlyph name="search" /></span>
            {/if}
            <input
              bind:this={input}
              class="input"
              data-initial-focus
              type="search"
              role="combobox"
              dir="auto"
              enterkeyhint="search"
              autocomplete="off"
              autocapitalize="off"
              spellcheck="false"
              aria-label={messages.resolve(label)}
              aria-autocomplete="list"
              aria-expanded={showRows}
              aria-controls={listId}
              aria-activedescendant={showRows && active >= 0 ? optionId(listId, active) : undefined}
              placeholder={placeholder === undefined ? undefined : messages.resolve(placeholder)}
              value={query}
              oninput={(event) => onQuery(event.currentTarget.value)}
              onkeydown={keydown}
              onfocus={focused}
            />
            {#if query !== ""}
              <span class="clear">
                <Pressable label={controlRef("clear")} radius="pill" onPress={clear}>
                  <span class="glyph-box"><ControlGlyph name="close" /></span>
                </Pressable>
              </span>
            {/if}
          </div>
          {#if cancel}
            <span class="cancel">
              <ButtonFace label={controlRef("cancel")} variant="tertiary" onPress={close} />
            </span>
          {:else if wide}
            <IconButton icon="ui.close" label={controlRef("close")} onPress={close} />
          {/if}
        </div>

        <!-- The one area that scrolls. While it holds rows it takes focus, so
             the keyboard can scroll it (the rows themselves are not focusable:
             the field drives them). -->
        <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
        <div
          class="body"
          role={showRows ? "group" : undefined}
          aria-label={showRows ? messages.resolve(label) : undefined}
          tabindex={showRows ? 0 : undefined}
          ontouchmove={dragged}
        >
          {#if typed && onSubmit !== undefined && submitLabel !== undefined && status !== "loading"}
            <div class="submit">
              <Pressable onPress={() => onSubmit(query)} iosPress="highlight" radius="md">
                <span class="submit-face">
                  <span class="lead"><ControlGlyph name="search" /></span>
                  <Text msg={submitLabel} role="body" tone="inherit" maxLines={2} />
                </span>
              </Pressable>
            </div>
          {/if}
          {#if status === "loading"}
            <div class="message">
              <Spinner size="md" label={controlRef("loading")} />
            </div>
          {:else if status === "error"}
            <div class="message" data-testid="search-error">
              <Text msg={error ?? controlRef("noMatches")} role="callout" tone="secondary" />
              {#if onRetry !== undefined}
                <ButtonFace label={controlRef("retry")} variant="secondary" onPress={onRetry} />
              {/if}
            </div>
          {:else if items.length === 0}
            {#if typed ? (onSubmit === undefined || empty !== undefined) : hint !== undefined}
              <div class="message" data-testid="search-empty">
                <Text
                  msg={typed ? (empty ?? controlRef("noMatches")) : (hint ?? controlRef("noMatches"))}
                  role="callout"
                  tone="secondary"
                />
              </div>
            {/if}
          {/if}
          <!-- In the page even when empty, as the field names it. -->
          <div
            class="list"
            id={listId}
            role="listbox"
            aria-label={messages.resolve(label)}
            hidden={!showRows}
          >
            {#if showRows}
              {#each sections as section, s (section.id)}
                {#if section.items.length > 0}
                  <ul
                    class="group"
                    role="group"
                    aria-labelledby={section.title === undefined ? undefined : `${listId}-${section.id}`}
                  >
                    {#if section.title !== undefined}
                      <li class="heading" role="presentation" id={`${listId}-${section.id}`}>
                        <Text msg={section.title} role={look.value === "android" ? "label" : "footnote"} tone={look.value === "android" ? "accent" : "secondary"} />
                      </li>
                    {/if}
                    {#each section.items as item, index (item.id)}
                      {@render row(item, (offsets[s] ?? 0) + index)}
                    {/each}
                  </ul>
                {/if}
              {/each}
              {#if typed && more !== undefined}
                <p class="more"><Text msg={more} role="footnote" tone="secondary" /></p>
              {/if}
            {/if}
          </div>
        </div>
        <VisuallyHidden>
          <span role="status">
            {#if countText !== undefined}<Text msg={countText} />{/if}
          </span>
        </VisuallyHidden>
      </div>
    </div>
  {/snippet}
</Overlay>

<style>
  .frame {
    --inset-top: var(--wp-inset-top, env(safe-area-inset-top, 0px));
    --inset-bottom: var(--wp-inset-bottom, env(safe-area-inset-bottom, 0px));
    --inset-start: var(--wp-inset-start, env(safe-area-inset-left, 0px));
    --inset-end: var(--wp-inset-end, env(safe-area-inset-right, 0px));
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    pointer-events: auto;
  }

  /* Measured in the page (`watchKeyboardInset`), in CSS pixels. */
  .frame[data-keyboard-measured] {
    --wp-keyboard-inset: calc(var(--keyboard-measured) * 1px);
  }

  .panel {
    display: flex;
    flex: 1;
    flex-direction: column;
    box-sizing: border-box;
    min-block-size: 0;
    background: var(--wp-sys-surface-base);
    color: var(--wp-sys-text-primary);
    outline: none;
    animation: panel-fade var(--wp-motion-duration-base) var(--wp-motion-easing-out) both;
  }

  .frame[data-state="closing"] .panel {
    animation: panel-out var(--wp-motion-duration-fast) var(--wp-motion-easing-exit) both;
  }

  /* The top bar: the field and the way out. */
  .bar {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--wp-space-200);
    box-sizing: border-box;
    padding-block: calc(var(--inset-top) + var(--wp-space-200)) var(--wp-space-200);
    padding-inline: max(var(--wp-space-400), var(--inset-start)) max(var(--wp-space-400), var(--inset-end));
  }

  .field {
    position: relative;
    display: flex;
    flex: 1;
    align-items: center;
    gap: var(--wp-space-200);
    min-inline-size: 0;
    box-sizing: border-box;
    min-block-size: var(--wp-size-target-min);
    padding-inline: var(--wp-space-300);
    border-radius: var(--wp-radius-pill);
    color: var(--wp-sys-text-secondary);
  }

  .input {
    flex: 1;
    align-self: stretch;
    min-inline-size: 0;
    margin: 0;
    padding: var(--wp-space-200) 0;
    border: 0;
    background: transparent;
    color: var(--wp-sys-text-primary);
    font-family: var(--wp-type-body-family);
    /* At least 16 px, so iOS does not zoom in on the field. */
    font-size: max(16px, var(--wp-type-body-size));
    line-height: var(--wp-type-body-line);
    outline: none;
    appearance: none;
  }

  .input::placeholder {
    color: var(--wp-sys-text-tertiary);
    opacity: 1;
  }

  .input::-webkit-search-cancel-button,
  .input::-webkit-search-decoration {
    appearance: none;
  }

  .back,
  .clear {
    display: inline-flex;
    flex: none;
    color: var(--wp-sys-text-primary);
  }

  .clear {
    color: var(--wp-sys-text-secondary);
    margin-block: calc((var(--wp-size-icon-lg) - var(--wp-size-target-min)) / 2);
  }

  .cancel {
    display: contents;
  }

  .glyph-box {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    inline-size: var(--wp-size-icon-lg);
    block-size: var(--wp-size-icon-lg);
  }

  .magnifier {
    flex: none;
  }

  /* iOS: the filled search bar, a wash of the text colour. */
  .frame[data-look="ios"] .field {
    min-block-size: 2.5rem;
    background: color-mix(in srgb, var(--wp-sys-text-primary) 10%, transparent);
  }

  .frame[data-look="ios"] .bar {
    animation: bar-rise var(--wp-motion-duration-base) var(--wp-motion-easing-emphasized) both;
  }

  /* Android: the search view's header, a container a step off the page,
     with the field drawn into it and a divider under it. */
  .frame[data-look="android"]:not([data-wide]) .bar {
    gap: var(--wp-space-100);
    padding-inline-start: max(var(--wp-space-100), var(--inset-start));
    background: color-mix(in srgb, var(--wp-sys-text-primary) 5%, var(--wp-sys-surface-base));
    border-block-end: 1px solid var(--wp-sys-border-subtle);
  }

  .frame[data-look="android"]:not([data-wide]) .field {
    padding-inline: 0;
  }

  .frame[data-look="android"]:not([data-wide]) .panel {
    animation-name: panel-grow;
  }

  /* Web, narrow: an outlined field beside the back arrow. */
  .frame[data-look="web"]:not([data-wide]) .bar {
    gap: var(--wp-space-100);
    padding-inline-start: max(var(--wp-space-100), var(--inset-start));
    border-block-end: 1px solid var(--wp-sys-border-subtle);
  }

  .frame[data-look="web"]:not([data-wide]) .field {
    border-radius: var(--wp-radius-md);
    box-shadow: inset 0 0 0 var(--wp-border-frame-chip) var(--wp-sys-border-default);
  }

  .frame[data-look="web"]:not([data-wide]) .field:focus-within {
    box-shadow: inset 0 0 0 calc(var(--wp-border-frame-chip) + 1px) var(--wp-accent);
  }

  /* The list: the only area that scrolls. Its end pads by the keyboard, so
     the last rows scroll above it. */
  .body {
    flex: 1;
    min-block-size: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    -webkit-overflow-scrolling: touch;
    padding-block-end: max(var(--wp-keyboard-inset, 0px), var(--inset-bottom));
    scroll-padding-block-end: max(var(--wp-keyboard-inset, 0px), var(--inset-bottom));
  }

  .body:focus {
    outline: none;
  }

  .body:focus-visible {
    outline: var(--wp-focus-width) solid var(--wp-sys-focus-ring);
    outline-offset: calc(-1 * var(--wp-focus-width));
  }

  .list[hidden] {
    display: none;
  }

  .group {
    margin: 0;
    padding: 0 0 var(--wp-space-200);
    list-style: none;
  }

  .heading {
    padding: var(--wp-space-300) max(var(--wp-space-400), var(--inset-start)) var(--wp-space-100);
  }

  .row {
    position: relative;
    display: flex;
    align-items: center;
    gap: var(--wp-space-300);
    box-sizing: border-box;
    min-block-size: calc(var(--wp-size-target-min) + var(--wp-space-100));
    padding-block: var(--wp-space-200);
    padding-inline: max(var(--wp-space-400), var(--inset-start)) max(var(--wp-space-400), var(--inset-end));
    color: var(--wp-sys-text-primary);
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
  }

  /* iOS: hairlines between rows, starting where the text starts. */
  .row[data-look="ios"]:not(:last-child)::after {
    content: "";
    position: absolute;
    inset-block-end: 0;
    inset-inline: var(--row-text-start, var(--wp-space-400)) 0;
    border-block-end: 1px solid var(--wp-sys-border-subtle);
    pointer-events: none;
  }

  .row:has(.lead) {
    --row-text-start: calc(var(--wp-space-400) + var(--wp-size-icon-md) + var(--wp-space-300));
  }

  .row[data-active] {
    background: var(--wp-accent-container);
    color: var(--wp-on-accent-container);
  }

  .row[aria-disabled="true"] {
    color: var(--wp-sys-text-disabled);
    cursor: not-allowed;
  }

  .lead {
    display: inline-flex;
    flex: none;
    color: var(--wp-sys-text-secondary);
  }

  .text {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: var(--wp-space-050);
    min-inline-size: 0;
  }

  .trailing {
    flex: none;
  }

  .check {
    display: inline-flex;
    flex: none;
    inline-size: var(--wp-size-icon-md);
    block-size: var(--wp-size-icon-md);
    color: var(--wp-accent);
  }

  /* "Search for …": a row in the accent colour, above the results. */
  .submit {
    display: flex;
    padding: var(--wp-space-100) max(var(--wp-space-200), var(--inset-start)) 0;
    color: var(--wp-accent);
  }

  .submit > :global(.pressable) {
    flex: 1;
  }

  .submit-face {
    display: flex;
    align-items: center;
    gap: var(--wp-space-300);
    box-sizing: border-box;
    inline-size: 100%;
    min-block-size: var(--wp-size-target-min);
    padding-inline: var(--wp-space-200);
    text-align: start;
  }

  .submit .lead {
    color: inherit;
    inline-size: var(--wp-size-icon-md);
    block-size: var(--wp-size-icon-md);
  }

  .message {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--wp-space-300);
    padding: var(--wp-space-800) var(--wp-space-500);
    text-align: center;
  }

  .more {
    margin: 0;
    padding: var(--wp-space-200) max(var(--wp-space-400), var(--inset-start)) var(--wp-space-400);
  }

  /* Wide: a dialog near the top, over a scrim. */
  .frame[data-wide] {
    align-items: center;
    box-sizing: border-box;
    padding: max(var(--wp-space-800), 10vh) var(--wp-space-500) var(--wp-space-600);
    background: var(--wp-sys-surface-overlay);
    animation: scrim-in var(--wp-motion-duration-base) var(--wp-motion-easing-out) both;
  }

  .frame[data-wide][data-state="closing"] {
    animation: scrim-out var(--wp-motion-duration-fast) var(--wp-motion-easing-exit) both;
  }

  .frame[data-wide] .panel {
    flex: 0 1 auto;
    inline-size: min(100%, 40rem);
    max-block-size: min(100%, 36rem);
    border-radius: var(--wp-radius-xl);
    background: var(--wp-sys-surface-raised);
    box-shadow: var(--wp-elevation-4-shadow);
    overflow: hidden;
    animation-name: panel-in;
  }

  .frame[data-wide] .bar {
    padding: var(--wp-space-200) var(--wp-space-200) var(--wp-space-200) var(--wp-space-300);
    border-block-end: 1px solid var(--wp-sys-border-subtle);
    animation: none;
  }

  .frame[data-wide] .field {
    padding-inline: var(--wp-space-200);
    background: transparent;
  }

  .frame[data-wide] .body {
    padding-block: var(--wp-space-100) var(--wp-space-200);
  }

  .frame[data-wide] .row,
  .frame[data-wide] .heading,
  .frame[data-wide] .more {
    padding-inline: var(--wp-space-500);
  }

  /* A row on the web has the shape of its hover. */
  .frame[data-wide] .row[data-look="web"] {
    margin-inline: var(--wp-space-200);
    padding-inline: var(--wp-space-300);
    border-radius: var(--wp-radius-md);
  }

  :global([data-theme="sunlight"]) .frame[data-wide] .panel {
    border: var(--wp-border-frame-chip) solid var(--wp-sys-border-strong);
  }

  @keyframes panel-fade {
    from {
      opacity: 0;
    }
  }

  @keyframes panel-grow {
    from {
      opacity: 0;
      transform: scale(0.98);
      transform-origin: top center;
    }
  }

  @keyframes panel-in {
    from {
      opacity: 0;
      transform: translateY(calc(-1 * var(--wp-space-300))) scale(0.98);
    }
  }

  @keyframes panel-out {
    to {
      opacity: 0;
    }
  }

  @keyframes bar-rise {
    from {
      transform: translateY(var(--wp-space-600));
    }
  }

  @keyframes scrim-in {
    from {
      opacity: 0;
    }
  }

  @keyframes scrim-out {
    to {
      opacity: 0;
    }
  }
</style>
