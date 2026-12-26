<!--
  A category in the question catalog (04 §5.6): the glyph, the name, what a
  question pays ("Draw 3, keep 1") and how many are left. A tile is disabled
  with a reason when a curse or the game size blocks the whole category, and it
  is marked "All asked" when nothing is left. A disabled tile stays focusable
  so the reason can be read. The state is a word and a frame, never colour
  alone.
-->
<script lang="ts">
  import type { QuestionCategory } from "@jetlag/rules";
  import { getMessagesContext } from "../context/messages.ts";
  import Pressable from "../foundations/Pressable.svelte";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";
  import { CATEGORY_NAME_KEYS } from "./keys.ts";
  import QuestionCategoryIcon from "./QuestionCategoryIcon.svelte";
  import type { CardCost } from "./questions.ts";

  interface Props {
    category: QuestionCategory;
    cost: CardCost;
    /** Questions of this category not yet asked in this run. */
    remaining: number;
    total: number;
    state?: "available" | "disabled" | "allAsked";
    /** Why the category cannot be asked. Shown on a disabled tile. */
    disabledReason?: TextContent | undefined;
    selected?: boolean;
    onPress?: (() => void) | undefined;
  }

  const {
    category,
    cost,
    remaining,
    total,
    state = "available",
    disabledReason,
    selected = false,
    onPress,
  }: Props = $props();

  const messages = getMessagesContext();
  const name = $derived({ key: CATEGORY_NAME_KEYS[category] });
  const costRef = $derived({ key: "ask.tile.cost", params: { draw: cost.draw, keep: cost.keep } });
  const leftRef = $derived(
    state === "allAsked"
      ? { key: "ask.tile.allAsked" }
      : { key: "ask.tile.left", params: { remaining, total } },
  );
  const label = $derived({
    key: state === "disabled" ? "ask.tile.labelDisabled" : "ask.tile.label",
    params: {
      name: messages.resolve(name),
      cost: messages.resolve(costRef),
      left: messages.resolve(leftRef),
      reason: messages.resolve(disabledReason ?? { key: "ask.tile.unavailable" }),
    },
  });
  const inactive = $derived(state !== "available");
</script>

<div class="tile" data-category={category} data-state={state} data-selected={selected || undefined}>
  <Pressable
    {onPress}
    {label}
    pressed={onPress === undefined ? undefined : selected}
    disabled={inactive}
    disabledReason={state === "disabled" ? (disabledReason ?? { key: "ask.tile.unavailable" }) : state === "allAsked" ? { key: "ask.tile.allAsked" } : undefined}
    radius="md"
  >
    <span class="inner" aria-hidden="true">
      <QuestionCategoryIcon {category} size="lg" disabled={state === "disabled"} />
      <Text msg={name} role="cardTitle" tone="inherit" />
      <Text msg={costRef} role="caption" tone="inherit" numeric />
      <Text msg={leftRef} role="label" tone="inherit" numeric />
      {#if state === "disabled"}
        <Text msg={disabledReason ?? { key: "ask.tile.unavailable" }} role="caption" tone="inherit" maxLines={2} />
      {/if}
    </span>
  </Pressable>
</div>

<style>
  .tile {
    box-sizing: border-box;
    border: var(--wp-border-frame-card) solid var(--wp-sys-border-strong);
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-text-primary);
    min-inline-size: 0;
    overflow: hidden;
    container-type: inline-size;
    /* A selected tile shows its frame, not a grey layer. */
    --wp-state-selected: 0;
  }

  .tile[data-selected] {
    outline: var(--wp-focus-width) solid currentColor;
    outline-offset: 2px;
  }

  .tile[data-state="disabled"] {
    border-style: dashed;
    background: var(--wp-sys-surface-sunken);
    color: var(--wp-sys-text-secondary);
  }

  .tile[data-state="allAsked"] {
    background: var(--wp-sys-surface-sunken);
    color: var(--wp-sys-text-secondary);
    border-style: dotted;
  }

  .inner {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--wp-space-100);
    min-inline-size: 0;
    padding: var(--wp-space-300);
    text-align: start;
    overflow-wrap: break-word;
  }

  /* A long category name in a narrow tile shrinks to fit on one line
     instead of running past the edge. */
  .inner :global([data-type="cardTitle"]) {
    max-inline-size: 100%;
    font-size: min(var(--wp-type-card-title-size), 11.5cqi);
    overflow-wrap: normal;
  }
</style>
