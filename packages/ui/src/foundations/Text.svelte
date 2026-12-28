<!--
  All text rendering (04 §5.1). `msg` is a resolved message, a message
  reference (resolved here, so it follows the locale) or user text. A raw
  string does not compile.

  Markup in a message maps to elements: {#b} is bold and {#i} is italic.
  Other markup renders its content and nothing else until a component for it
  exists. User text gets `dir="auto"` and is isolated from the text around it.
  `numeric` is for numbers, times and codes: it uses tabular figures and
  stays left-to-right in right-to-left text, so `12:04` never reorders.
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import { isMsgRef, isUserText, type TextContent } from "../msg.ts";
  import { markupTree, type MarkupNode } from "./markup.ts";
  import {
    type TextRole,
    type TextTone,
    UPPERCASE_ROLES,
  } from "./text-roles.ts";
  import { unitRuns } from "./unit-case.ts";

  type Element =
    | "span"
    | "p"
    | "div"
    | "label"
    | "legend"
    | "figcaption"
    | "strong"
    | "em"
    | "h1"
    | "h2"
    | "h3"
    | "h4"
    | "h5"
    | "h6";

  interface Props {
    msg: TextContent;
    role?: TextRole;
    tone?: TextTone;
    /** Tabular figures, left-to-right, for values that change in place. */
    numeric?: boolean;
    /** Clamp to this many lines. The full text stays in the page. */
    maxLines?: number | undefined;
    balance?: boolean;
    /**
     * For a value with no spaces that must not push the layout wider: an
     * email address, a link, a code. It breaks at any character, without
     * inserting a hyphen. Ordinary text never needs it.
     */
    breakAnywhere?: boolean;
    /**
     * Stays selectable in an installed app, where interface text is not
     * (ThemeProvider `installed`): codes, links, rules text.
     */
    selectable?: boolean;
    /** Defaults to the role's own setting. Skipped for scripts without case. */
    uppercase?: boolean | undefined;
    as?: Element;
    id?: string | undefined;
  }

  const {
    msg,
    role = "body",
    tone = "primary",
    numeric = false,
    maxLines,
    balance = false,
    breakAnywhere = false,
    selectable = false,
    uppercase,
    as = "span",
    id,
  }: Props = $props();

  const messages = getMessagesContext();

  const user = $derived(isUserText(msg));
  const tree = $derived<MarkupNode[] | undefined>(
    !isUserText(msg) && isMsgRef(msg)
      ? markupTree(messages.resolveParts(msg))
      : undefined,
  );
  const plain = $derived(tree === undefined ? messages.resolve(msg) : "");
  const upper = $derived(uppercase ?? UPPERCASE_ROLES.has(role));
</script>

{#snippet cased(value: string)}
  {#if upper}
    <!-- One line: whitespace between the runs would show. -->
    {#each unitRuns(value) as run}{#if run.unit}<span class="unit">{run.text}</span>{:else}{run.text}{/if}{/each}
  {:else}
    {value}
  {/if}
{/snippet}

{#snippet nodes(list: readonly MarkupNode[])}
  {#each list as node}
    {#if node.type === "text"}
      {@render cased(node.value)}
    {:else if node.name === "b"}
      <strong>{@render nodes(node.children)}</strong>
    {:else if node.name === "i"}
      <em>{@render nodes(node.children)}</em>
    {:else if node.name === "nowrap"}
      <span class="nowrap">{@render nodes(node.children)}</span>
    {:else}
      {@render nodes(node.children)}
    {/if}
  {/each}
{/snippet}

<svelte:element
  this={as}
  {id}
  class={[
    "text",
    numeric && "numeric",
    balance && "balance",
    breakAnywhere && "anywhere",
    upper && "upper",
    maxLines !== undefined && "clamp",
    user && "user",
    selectable && "wp-selectable",
  ]}
  data-type={role}
  data-tone={tone}
  dir={numeric ? "ltr" : undefined}
  style:--wp-text-lines={maxLines}
>
  {#if tree !== undefined}
    {@render nodes(tree)}
  {:else if user}
    <span class="isolate" dir="auto">{plain}</span>
  {:else}
    {@render cased(plain)}
  {/if}
</svelte:element>

<style>
  .text {
    margin: 0;
    color: var(--wp-sys-text-primary);
    overflow-wrap: break-word;
  }

  .text[data-tone="secondary"] {
    color: var(--wp-sys-text-secondary);
  }

  .text[data-tone="tertiary"] {
    color: var(--wp-sys-text-tertiary);
  }

  .text[data-tone="inverse"] {
    color: var(--wp-sys-text-inverse);
  }

  .text[data-tone="accent"] {
    color: var(--wp-accent);
  }

  .text[data-tone="success"] {
    color: var(--wp-sys-status-success-fg);
  }

  .text[data-tone="warning"] {
    color: var(--wp-sys-status-warning-fg);
  }

  .text[data-tone="danger"] {
    color: var(--wp-sys-status-danger-fg);
  }

  .text[data-tone="inherit"] {
    color: inherit;
  }

  .upper {
    text-transform: uppercase;
  }

  /* "500 m" is metres: a unit symbol keeps its case (unit-case.ts). */
  .unit {
    text-transform: none;
  }

  /* Scripts without case keep their text as written. */
  .upper:is(
      :lang(ar),
      :lang(fa),
      :lang(ur),
      :lang(he),
      :lang(hi),
      :lang(th),
      :lang(ja),
      :lang(ko),
      :lang(zh)
    ) {
    text-transform: none;
  }

  .numeric {
    font-variant-numeric: var(--wp-font-numeric-tabular);
    font-feature-settings: var(--wp-font-numeric-features);
    unicode-bidi: isolate;
    text-align: match-parent;
  }

  .anywhere {
    overflow-wrap: anywhere;
  }

  .balance {
    text-wrap: balance;
  }

  /* User text takes its direction from its own letters, inside the box, so
     a right-to-left name still lines up with a left-to-right layout. */
  .isolate {
    unicode-bidi: isolate;
  }

  .clamp {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: var(--wp-text-lines);
    line-clamp: var(--wp-text-lines);
    overflow: hidden;
  }

  [data-type="display"] {
    font-family: var(--wp-type-display-family);
    font-size: var(--wp-type-display-size);
    line-height: var(--wp-type-display-line);
    font-weight: var(--wp-type-display-weight, 400);
    font-stretch: calc(var(--wp-type-display-width, 100) * 1%);
    letter-spacing: calc(var(--wp-type-display-tracking, 0) * 1em);
  }

  [data-type="title1"] {
    font-family: var(--wp-type-title1-family);
    font-size: var(--wp-type-title1-size);
    line-height: var(--wp-type-title1-line);
    font-weight: var(--wp-type-title1-weight, 400);
    font-stretch: calc(var(--wp-type-title1-width, 100) * 1%);
    letter-spacing: calc(var(--wp-type-title1-tracking, 0) * 1em);
  }

  [data-type="title2"] {
    font-family: var(--wp-type-title2-family);
    font-size: var(--wp-type-title2-size);
    line-height: var(--wp-type-title2-line);
    font-weight: var(--wp-type-title2-weight, 400);
    font-stretch: calc(var(--wp-type-title2-width, 100) * 1%);
    letter-spacing: calc(var(--wp-type-title2-tracking, 0) * 1em);
  }

  [data-type="title3"] {
    font-family: var(--wp-type-title3-family);
    font-size: var(--wp-type-title3-size);
    line-height: var(--wp-type-title3-line);
    font-weight: var(--wp-type-title3-weight, 400);
    font-stretch: calc(var(--wp-type-title3-width, 100) * 1%);
    letter-spacing: calc(var(--wp-type-title3-tracking, 0) * 1em);
  }

  [data-type="headline"] {
    font-family: var(--wp-type-headline-family);
    font-size: var(--wp-type-headline-size);
    line-height: var(--wp-type-headline-line);
    font-weight: var(--wp-type-headline-weight, 400);
    font-stretch: calc(var(--wp-type-headline-width, 100) * 1%);
    letter-spacing: calc(var(--wp-type-headline-tracking, 0) * 1em);
  }

  [data-type="body"] {
    font-family: var(--wp-type-body-family);
    font-size: var(--wp-type-body-size);
    line-height: var(--wp-type-body-line);
    font-weight: var(--wp-type-body-weight, 400);
    font-stretch: calc(var(--wp-type-body-width, 100) * 1%);
    letter-spacing: calc(var(--wp-type-body-tracking, 0) * 1em);
  }

  [data-type="bodyStrong"] {
    font-family: var(--wp-type-body-strong-family);
    font-size: var(--wp-type-body-strong-size);
    line-height: var(--wp-type-body-strong-line);
    font-weight: var(--wp-type-body-strong-weight, 400);
    font-stretch: calc(var(--wp-type-body-strong-width, 100) * 1%);
    letter-spacing: calc(var(--wp-type-body-strong-tracking, 0) * 1em);
  }

  [data-type="callout"] {
    font-family: var(--wp-type-callout-family);
    font-size: var(--wp-type-callout-size);
    line-height: var(--wp-type-callout-line);
    font-weight: var(--wp-type-callout-weight, 400);
    font-stretch: calc(var(--wp-type-callout-width, 100) * 1%);
    letter-spacing: calc(var(--wp-type-callout-tracking, 0) * 1em);
  }

  [data-type="footnote"] {
    font-family: var(--wp-type-footnote-family);
    font-size: var(--wp-type-footnote-size);
    line-height: var(--wp-type-footnote-line);
    font-weight: var(--wp-type-footnote-weight, 400);
    font-stretch: calc(var(--wp-type-footnote-width, 100) * 1%);
    letter-spacing: calc(var(--wp-type-footnote-tracking, 0) * 1em);
  }

  [data-type="caption"] {
    font-family: var(--wp-type-caption-family);
    font-size: var(--wp-type-caption-size);
    line-height: var(--wp-type-caption-line);
    font-weight: var(--wp-type-caption-weight, 400);
    font-stretch: calc(var(--wp-type-caption-width, 100) * 1%);
    letter-spacing: calc(var(--wp-type-caption-tracking, 0) * 1em);
  }

  [data-type="label"] {
    font-family: var(--wp-type-label-family);
    font-size: var(--wp-type-label-size);
    line-height: var(--wp-type-label-line);
    font-weight: var(--wp-type-label-weight, 400);
    font-stretch: calc(var(--wp-type-label-width, 100) * 1%);
    letter-spacing: calc(var(--wp-type-label-tracking, 0) * 1em);
  }

  [data-type="button"] {
    font-family: var(--wp-type-button-family);
    font-size: var(--wp-type-button-size);
    line-height: var(--wp-type-button-line);
    font-weight: var(--wp-type-button-weight, 400);
    font-stretch: calc(var(--wp-type-button-width, 100) * 1%);
    letter-spacing: calc(var(--wp-type-button-tracking, 0) * 1em);
  }

  [data-type="cardTitle"] {
    font-family: var(--wp-type-card-title-family);
    font-size: var(--wp-type-card-title-size);
    line-height: var(--wp-type-card-title-line);
    font-weight: var(--wp-type-card-title-weight, 400);
    font-stretch: calc(var(--wp-type-card-title-width, 100) * 1%);
    letter-spacing: calc(var(--wp-type-card-title-tracking, 0) * 1em);
  }

  [data-type="cardBody"] {
    font-family: var(--wp-type-card-body-family);
    font-size: var(--wp-type-card-body-size);
    line-height: var(--wp-type-card-body-line);
    font-weight: var(--wp-type-card-body-weight, 400);
    font-stretch: calc(var(--wp-type-card-body-width, 100) * 1%);
    letter-spacing: calc(var(--wp-type-card-body-tracking, 0) * 1em);
  }

  [data-type="banner"] {
    font-family: var(--wp-type-banner-family);
    font-size: var(--wp-type-banner-size);
    line-height: var(--wp-type-banner-line);
    font-weight: var(--wp-type-banner-weight, 400);
    font-stretch: calc(var(--wp-type-banner-width, 100) * 1%);
    letter-spacing: calc(var(--wp-type-banner-tracking, 0) * 1em);
  }

  [data-type="diagramTitle"] {
    font-family: var(--wp-type-diagram-title-family);
    font-size: var(--wp-type-diagram-title-size);
    line-height: var(--wp-type-diagram-title-line);
    font-weight: var(--wp-type-diagram-title-weight, 400);
    font-stretch: calc(var(--wp-type-diagram-title-width, 100) * 1%);
    letter-spacing: calc(var(--wp-type-diagram-title-tracking, 0) * 1em);
  }

  [data-type="diagramLabel"] {
    font-family: var(--wp-type-diagram-label-family);
    font-size: var(--wp-type-diagram-label-size);
    line-height: var(--wp-type-diagram-label-line);
    font-weight: var(--wp-type-diagram-label-weight, 400);
    font-stretch: calc(var(--wp-type-diagram-label-width, 100) * 1%);
    letter-spacing: calc(var(--wp-type-diagram-label-tracking, 0) * 1em);
  }

  [data-type="timerXl"] {
    font-family: var(--wp-type-timer-xl-family);
    font-size: var(--wp-type-timer-xl-size);
    line-height: var(--wp-type-timer-xl-line);
    font-weight: var(--wp-type-timer-xl-weight, 400);
    font-stretch: calc(var(--wp-type-timer-xl-width, 100) * 1%);
    letter-spacing: calc(var(--wp-type-timer-xl-tracking, 0) * 1em);
    font-variant-numeric: var(--wp-type-timer-xl-numeric);
    font-feature-settings: var(--wp-type-timer-xl-features);
  }

  [data-type="timerL"] {
    font-family: var(--wp-type-timer-l-family);
    font-size: var(--wp-type-timer-l-size);
    line-height: var(--wp-type-timer-l-line);
    font-weight: var(--wp-type-timer-l-weight, 400);
    font-stretch: calc(var(--wp-type-timer-l-width, 100) * 1%);
    letter-spacing: calc(var(--wp-type-timer-l-tracking, 0) * 1em);
    font-variant-numeric: var(--wp-type-timer-l-numeric);
    font-feature-settings: var(--wp-type-timer-l-features);
  }

  [data-type="timerM"] {
    font-family: var(--wp-type-timer-m-family);
    font-size: var(--wp-type-timer-m-size);
    line-height: var(--wp-type-timer-m-line);
    font-weight: var(--wp-type-timer-m-weight, 400);
    font-stretch: calc(var(--wp-type-timer-m-width, 100) * 1%);
    letter-spacing: calc(var(--wp-type-timer-m-tracking, 0) * 1em);
    font-variant-numeric: var(--wp-type-timer-m-numeric);
    font-feature-settings: var(--wp-type-timer-m-features);
  }

  [data-type="timerS"] {
    font-family: var(--wp-type-timer-s-family);
    font-size: var(--wp-type-timer-s-size);
    line-height: var(--wp-type-timer-s-line);
    font-weight: var(--wp-type-timer-s-weight, 400);
    font-stretch: calc(var(--wp-type-timer-s-width, 100) * 1%);
    letter-spacing: calc(var(--wp-type-timer-s-tracking, 0) * 1em);
    font-variant-numeric: var(--wp-type-timer-s-numeric);
    font-feature-settings: var(--wp-type-timer-s-features);
  }

  [data-type="code"] {
    font-family: var(--wp-type-code-family);
    font-size: var(--wp-type-code-size);
    line-height: var(--wp-type-code-line);
    font-weight: var(--wp-type-code-weight, 400);
    font-stretch: calc(var(--wp-type-code-width, 100) * 1%);
    letter-spacing: calc(var(--wp-type-code-tracking, 0) * 1em);
  }



  /* Kept on one line when it fits (an email address, a station name); an
     inline-block moves to the next line whole, and only something longer
     than a full line breaks inside. */
  .nowrap {
    display: inline-block;
    max-inline-size: 100%;
    overflow-wrap: anywhere;
  }
</style>
