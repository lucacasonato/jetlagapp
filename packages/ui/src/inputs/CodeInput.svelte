<!--
  A code of fixed length: the email one-time code and the room join code
  (04 §5.2). It is one real input drawn as cells, so autofill
  (`one-time-code`, which also offers codes from Mail and SMS), paste of the
  whole code and the platform keyboards all work. Spaces and dashes in a pasted
  code are dropped. The cells are decoration for assistive technology: it
  hears one field and "Digit 3 of 6" as it types. The code is always shown
  left to right.

  States: empty, partial, complete, error, verifying (the field is read-only
  and says so in text).

  Focus: the cell the next character goes into is outlined and shows a caret.
  Focus from the keyboard also rings that cell (the last one when the code is
  full); a tap or the app's own focus does not (04 §2.11).

  Caret and selection: the cells mirror `selectionStart` and `selectionEnd` of
  the real input, so an arrow key, a long press, "select all" and a drag show
  in the cells. A tap on a filled cell selects its character, so typing
  replaces it; a tap on an empty cell puts the caret after the last character.
  Typing into a full code overwrites the character at the caret. An edit in the
  middle keeps the caret where it is: the input is rewritten only when the
  cleaning changed it, and then the caret is mapped through the cleaning.
  Android keyboards (Gboard) compose text: while a composition runs the input
  is not rewritten, so the composition is not cancelled, and the cells follow
  the cleaned text. The text of the input is laid out on the grid of the cells
  (`letter-spacing`), so the selection handles of the platform sit on them.
-->
<script lang="ts">
  import { installFocusModality } from "../a11y/focus-modality.ts";
  import { controlRef } from "../context/control-messages.ts";
  import VisuallyHidden from "../a11y/VisuallyHidden.svelte";
  import Text from "../foundations/Text.svelte";
  import { type TextContent, userText } from "../msg.ts";
  import {
    type CodeBefore,
    type CodeCharset,
    codeCells,
    editCode,
    isComplete,
    nearestCell,
    tapSelection,
  } from "./code.ts";
  import ControlGlyph from "./ControlGlyph.svelte";
  import { fieldIds } from "./field.ts";

  interface Props {
    label: TextContent;
    value?: string;
    length?: number;
    charset?: CodeCharset;
    /**
     * Cells per group: a wider gap after every `group` cells, for a code that
     * is printed in groups (`ABCD-EFGH` is `length` 8, `group` 4).
     */
    group?: number | undefined;
    /** Calls `onComplete` as soon as the code is full. Otherwise on Enter. */
    autoSubmit?: boolean;
    onComplete?: ((code: string) => void) | undefined;
    status?: "idle" | "error" | "verifying";
    error?: TextContent | undefined;
    disabled?: boolean;
    /**
     * The `autocomplete` hint. Digits default to `one-time-code` (Android and
     * iOS offer the code from a message); letters default to `off`, as a
     * room code is not a one-time code and must not bring up that sheet.
     */
    autocomplete?: "one-time-code" | "off" | undefined;
    element?: HTMLInputElement | undefined;
  }

  let {
    label,
    value = $bindable(""),
    length = 6,
    charset = "digits",
    group,
    autoSubmit = false,
    onComplete,
    status = "idle",
    error,
    disabled = false,
    autocomplete,
    element = $bindable(),
  }: Props = $props();

  const baseId = $props.id();
  const ids = fieldIds(baseId);
  let focused = $state(false);
  // Focus came from the keyboard: the focus ring shows.
  let ring = $state(false);
  $effect(() => installFocusModality(document));
  // The position just typed, spoken once. Backspace and focus say nothing.
  let spoken = $state<number | undefined>();

  const cells = $derived(codeCells(value, length));
  /** A dash follows this cell: the end of a group, not of the code. */
  const groupEnd = (index: number) =>
    group !== undefined && group > 0 && index < length - 1 && (index + 1) % group === 0;
  const complete = $derived(isComplete(value, length));
  const failed = $derived(status === "error" && error !== undefined);
  const verifying = $derived(status === "verifying");

  // The selection of the real input, as the cells draw it.
  let selection = $state({ start: 0, end: 0 });
  const collapsed = $derived(selection.start === selection.end);
  const caretAt = $derived(Math.min(selection.start, value.length));
  const activeIndex = $derived(
    focused && collapsed && caretAt < length ? caretAt : -1,
  );
  /** A full code with the caret after its last character. */
  const caretAtEnd = $derived(
    focused && collapsed && !verifying && caretAt >= length,
  );
  const ringIndex = $derived(
    focused && ring ? Math.min(caretAt, length - 1) : -1,
  );
  const selected = (index: number) =>
    focused && !collapsed && !verifying && index >= selection.start && index < selection.end;

  let cellsElement = $state<HTMLElement | undefined>();
  // Where the text of the input starts and how far its characters are apart, in px.
  let grid = $state<{ start: number; spacing: number } | undefined>();
  const px = (n: number | undefined) => n === undefined ? undefined : `${n}px`;
  let composing = false;
  // Counts the edits, so that a late caret of a tap does not undo typing.
  let edits = 0;
  // What the input held after the last edit: the next edit is read against it.
  let before: CodeBefore = { value: "", start: 0, end: 0 };

  function focus(): void {
    focused = true;
    ring = document.documentElement.getAttribute("data-input") === "keyboard";
    readSelection();
  }

  function blur(): void {
    focused = false;
    ring = false;
  }

  function readSelection(): void {
    if (element === undefined) return;
    const start = element.selectionStart ?? element.value.length;
    const end = element.selectionEnd ?? start;
    if (start !== selection.start || end !== selection.end) {
      selection = { start, end };
    }
    if (!composing) before = { value: element.value, start, end };
  }

  function select(start: number, end: number): void {
    if (element === undefined) return;
    element.setSelectionRange(start, end);
    readSelection();
  }

  // The real input is written only when the app changed `value`: writing it
  // moves the caret and ends a composition.
  $effect(() => {
    if (element !== undefined && !composing && element.value !== value) {
      element.value = value;
      readSelection();
    }
  });

  // A selection moves without an input event: an arrow key, a long press, the
  // handles of the platform, "select all". `selectionchange` fires on the
  // document in Chrome and Safari, and on the input in Firefox.
  $effect(() => {
    const onChange = () => {
      if (document.activeElement === element) readSelection();
    };
    document.addEventListener("selectionchange", onChange);
    return () => document.removeEventListener("selectionchange", onChange);
  });

  // Lay the text of the input out on the cells, so that the handles and the
  // native caret of the platform are at the cells. The text is invisible.
  $effect(() => {
    const host = cellsElement;
    const field = element;
    if (host === undefined || field === undefined) return;
    const align = () => {
      const boxes = [...host.querySelectorAll<HTMLElement>(".cell")].map((cell) => cell.getBoundingClientRect());
      const first = boxes[0];
      const last = boxes[boxes.length - 1];
      if (first === undefined || last === undefined) return;
      const pitch = boxes.length > 1 ? (last.left - first.left) / (boxes.length - 1) : first.width;
      const canvas = document.createElement("canvas").getContext("2d");
      if (canvas === null) return;
      const style = getComputedStyle(field);
      // Not `font`: the shorthand is empty when a longhand it cannot hold is set.
      canvas.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const glyph = canvas.measureText("0").width;
      const origin = host.getBoundingClientRect().left;
      grid = {
        start: first.left - origin + first.width / 2 - glyph / 2,
        spacing: pitch - glyph,
      };
    };
    align();
    const observer = new ResizeObserver(align);
    observer.observe(host);
    void document.fonts.ready.then(align);
    return () => observer.disconnect();
  });

  /** Cleans the input after an edit, keeping the caret where the edit left it. */
  function commit(target: HTMLInputElement): void {
    edits += 1;
    const previous = value;
    const caret = target.selectionStart ?? target.value.length;
    const edit = editCode(target.value, caret, before, charset, length);
    // Firefox ends a composition with `compositionend` and then `input`: the
    // second finds the text done, and must not clear what the first spoke.
    if (edit.value === previous && target.value === previous) {
      readSelection();
      return;
    }
    value = edit.value;
    spoken = value.length > previous.length ? value.length : undefined;
    // While a keyboard composes, its text is left alone until it ends.
    if (composing) return;
    if (target.value !== edit.value) target.value = edit.value;
    target.setSelectionRange(edit.caret, edit.caret);
    readSelection();
    if (autoSubmit && isComplete(value, length) && value !== previous) {
      onComplete?.(value);
    }
  }

  function input(event: Event): void {
    commit(event.currentTarget as HTMLInputElement);
  }

  function compositionstart(): void {
    composing = true;
  }

  function compositionend(event: CompositionEvent): void {
    composing = false;
    commit(event.currentTarget as HTMLInputElement);
  }

  /**
   * A tap. The platform put the caret where the invisible text is; the cells
   * say where the person meant: a filled cell selects its character. A drag
   * or a long press made a selection of its own, and it stays.
   */
  function tap(event: MouseEvent): void {
    if (element === undefined || cellsElement === undefined || verifying) return;
    if (element.selectionStart !== element.selectionEnd) return;
    const boxes = [...cellsElement.querySelectorAll<HTMLElement>(".cell")].map((cell) => cell.getBoundingClientRect());
    const { start, end } = tapSelection(nearestCell(event.clientX, boxes), value.length);
    select(start, end);
    const made = edits;
    // Some platforms place the caret once more after the click.
    requestAnimationFrame(() => {
      if (made === edits && document.activeElement === element && element?.selectionStart === element?.selectionEnd) {
        select(start, end);
      }
    });
  }

  function keydown(event: KeyboardEvent): void {
    if (event.key === "Enter" && !autoSubmit && complete) onComplete?.(value);
  }

  // The text of the input ends past the last cell, and an input scrolls to
  // show its caret. It must not: the layout has to stay on the cells.
  function scroll(event: Event): void {
    (event.currentTarget as HTMLInputElement).scrollLeft = 0;
  }
</script>

<div class="code" data-status={status} data-complete={complete || undefined}>
  <label class="label" for={ids.control}><Text msg={label} role="label" tone="secondary" /></label>
  <div class="cells" dir="ltr" style:--wp-code-length={length} bind:this={cellsElement}>
    <input
      bind:this={element}
      class="real"
      id={ids.control}
      type="text"
      dir="ltr"
      style:--wp-code-start={px(grid?.start)}
      style:--wp-code-spacing={px(grid?.spacing)}
      inputmode={charset === "digits" ? "numeric" : "text"}
      autocomplete={autocomplete ?? (charset === "digits" ? "one-time-code" : "off")}
      autocapitalize={charset === "digits" ? "off" : "characters"}
      autocorrect="off"
      spellcheck="false"
      enterkeyhint="done"
      {disabled}
      readonly={verifying}
      aria-invalid={failed || undefined}
      aria-busy={verifying || undefined}
      aria-describedby={failed ? ids.error : undefined}
      onfocus={focus}
      onblur={blur}
      oninput={input}
      oncompositionstart={compositionstart}
      oncompositionend={compositionend}
      onclick={tap}
      onscroll={scroll}
      onselect={readSelection}
      onkeyup={readSelection}
      onkeydown={(event) => {
        // Tab, arrows: the person is using the keyboard.
        if (focused && event.key !== "Enter") {
          ring = document.documentElement.getAttribute("data-input") ===
            "keyboard";
        }
        keydown(event);
      }}
    />
    {#each cells as char, index (index)}
      <span
        class="cell"
        aria-hidden="true"
        data-filled={char !== "" || undefined}
        data-active={index === activeIndex || undefined}
        data-selected={selected(index) || undefined}
        data-ring={index === ringIndex || undefined}
      >
        {#if char !== ""}
          <Text msg={userText(char)} role="title2" tone="inherit" numeric />
        {/if}
        {#if index === activeIndex && !verifying}
          <span class="caret" data-at={char === "" ? "center" : "start"}></span>
        {:else if caretAtEnd && index === length - 1}
          <span class="caret" data-at="end"></span>
        {/if}
      </span>
      {#if groupEnd(index)}
        <span class="sep" aria-hidden="true"></span>
      {/if}
    {/each}
  </div>
  <div class="state">
    {#if verifying}
      <Text msg={controlRef("verifying")} role="footnote" tone="secondary" />
    {/if}
    <div aria-live="polite">
      {#if failed && error !== undefined}
        <div class="error" id={ids.error}>
          <ControlGlyph name="alert" />
          <Text msg={error} role="footnote" tone="danger" />
        </div>
      {/if}
    </div>
  </div>
  <VisuallyHidden>
    <span role="status">
      {#if complete && spoken !== undefined}
        <Text msg={controlRef("codeComplete")} />
      {:else if spoken !== undefined}
        <Text
          msg={controlRef(charset === "digits" ? "codeDigit" : "codeCharacter", {
            position: spoken,
            length,
          })}
        />
      {/if}
    </span>
  </VisuallyHidden>
</div>

<style>
  .code {
    display: grid;
    gap: var(--wp-space-100);
    min-inline-size: 0;
  }

  .cells {
    position: relative;
    /* A row of equal cells; a dash between two groups takes its own width. */
    display: flex;
    gap: var(--wp-space-200);
    max-inline-size: calc(var(--wp-code-length) * 4.5rem);
    border-radius: var(--wp-radius-md);
  }

  /* The real input lies over the cells and takes the taps. Its text is
     invisible: the cells draw it, and the caret and the selection too. 16 px
     stops iOS zooming in on focus. A monospace font and a letter spacing, set
     from the cells, put each character of the text on its cell, so the native
     handles and the caret of the platform are at the cells. */
  .real {
    position: absolute;
    inset: 0;
    z-index: 1;
    inline-size: 100%;
    block-size: 100%;
    margin: 0;
    padding: 0;
    border: 0;
    background: transparent;
    color: transparent;
    caret-color: transparent;
    padding-inline-start: var(--wp-code-start, 0);
    letter-spacing: var(--wp-code-spacing, 0);
    font-family: ui-monospace, monospace;
    font-size: 16px;
    font-variant-ligatures: none;
    text-align: start;
    text-transform: none;
    opacity: 0.01;
    cursor: text;
    -webkit-tap-highlight-color: transparent;
  }

  .real::selection {
    background: transparent;
  }


  .cell {
    position: relative;
    flex: 1 1 0;
    min-inline-size: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    min-block-size: var(--wp-size-target-primary);
    border: var(--wp-border-frame-chip) solid var(--wp-sys-border-default);
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-text-primary);
  }

  /* Between two groups: the dash of the printed code. */
  .sep {
    flex: 0 0 var(--wp-space-300);
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .sep::before {
    content: "";
    inline-size: 100%;
    block-size: 2px;
    border-radius: 1px;
    background: var(--wp-sys-text-secondary);
  }

  .cell[data-active] {
    border-color: var(--wp-accent);
    box-shadow: inset 0 0 0 1px var(--wp-accent);
  }

  /* Keyboard focus: the ring goes round the cell being typed into. */
  .cell[data-ring] {
    outline: var(--wp-focus-width) solid var(--wp-sys-focus-ring);
    outline-offset: var(--wp-focus-offset);
  }

  .caret {
    inline-size: 2px;
    block-size: 1.4em;
    border-radius: 1px;
    background: var(--wp-accent);
    animation: blink 1.06s steps(1) infinite;
  }

  /* Between two characters: at the start of a filled cell, or at the end of
     the code, after its last character. */
  .caret[data-at="start"],
  .caret[data-at="end"] {
    position: absolute;
    inset-block-start: 50%;
    translate: 0 -50%;
  }

  .caret[data-at="start"] {
    inset-inline-start: var(--wp-space-100);
  }

  .caret[data-at="end"] {
    inset-inline-end: var(--wp-space-100);
  }

  @keyframes blink {
    50% {
      opacity: 0;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .caret {
      animation: none;
    }
  }

  .cell[data-filled] {
    background: var(--wp-accent-container);
    color: var(--wp-on-accent-container);
  }

  /* Selected: what typing replaces. */
  .cell[data-selected] {
    border-color: var(--wp-accent);
    background: var(--wp-accent);
    color: var(--wp-on-accent);
  }

  .code[data-status="error"] .cell {
    border-color: var(--wp-sys-status-danger-fg);
    box-shadow: inset 0 0 0 1px var(--wp-sys-status-danger-fg);
  }

  .code[data-status="verifying"] .cell {
    border-style: dashed;
  }

  .real:disabled ~ .cell {
    border-color: var(--wp-sys-border-subtle);
    background: var(--wp-sys-surface-sunken);
    color: var(--wp-sys-text-disabled);
  }

  .error {
    display: flex;
    align-items: flex-start;
    gap: var(--wp-space-100);
    color: var(--wp-sys-status-danger-fg);
  }
</style>
