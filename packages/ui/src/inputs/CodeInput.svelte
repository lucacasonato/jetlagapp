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
-->
<script lang="ts">
  import { installFocusModality } from "../a11y/focus-modality.ts";
  import { controlRef } from "../context/control-messages.ts";
  import VisuallyHidden from "../a11y/VisuallyHidden.svelte";
  import Text from "../foundations/Text.svelte";
  import { type TextContent, userText } from "../msg.ts";
  import { type CodeCharset, codeCells, isComplete, normaliseCode } from "./code.ts";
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
  const activeIndex = $derived(focused && !complete ? value.length : -1);
  const ringIndex = $derived(
    focused && ring ? Math.min(value.length, length - 1) : -1,
  );

  function focus(): void {
    focused = true;
    ring = document.documentElement.getAttribute("data-input") === "keyboard";
  }

  function blur(): void {
    focused = false;
    ring = false;
  }
  const failed = $derived(status === "error" && error !== undefined);
  const verifying = $derived(status === "verifying");

  function input(event: Event): void {
    const target = event.currentTarget as HTMLInputElement;
    const before = value;
    value = normaliseCode(target.value, charset, length);
    // The input shows the cleaned code, so the cells and the input agree.
    target.value = value;
    spoken = value.length > before.length ? value.length : undefined;
    if (autoSubmit && isComplete(value, length) && value !== before) {
      onComplete?.(value);
    }
  }

  function keydown(event: KeyboardEvent): void {
    if (event.key === "Enter" && !autoSubmit && complete) onComplete?.(value);
  }
</script>

<div class="code" data-status={status} data-complete={complete || undefined}>
  <label class="label" for={ids.control}><Text msg={label} role="label" tone="secondary" /></label>
  <div class="cells" dir="ltr" style:--wp-code-length={length}>
    <input
      bind:this={element}
      class="real"
      id={ids.control}
      type="text"
      inputmode={charset === "digits" ? "numeric" : "text"}
      autocomplete="one-time-code"
      autocapitalize={charset === "digits" ? "off" : "characters"}
      autocorrect="off"
      spellcheck="false"
      enterkeyhint="done"
      {value}
      {disabled}
      readonly={verifying}
      aria-invalid={failed || undefined}
      aria-busy={verifying || undefined}
      aria-describedby={failed ? ids.error : undefined}
      onfocus={focus}
      onblur={blur}
      oninput={input}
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
        data-ring={index === ringIndex || undefined}
      >
        {#if char !== ""}
          <Text msg={userText(char)} role="title2" tone="inherit" numeric />
        {:else if index === activeIndex && !verifying}
          <span class="caret"></span>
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
     invisible: the cells draw it. 16 px stops iOS zooming in on focus. */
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
    font-size: 16px;
    opacity: 0.01;
    cursor: text;
  }


  .cell {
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
