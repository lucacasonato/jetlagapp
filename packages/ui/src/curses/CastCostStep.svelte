<!--
  The "pay the cost" step of the casting wizard (04 §5.9.9). One body per
  kind of casting cost: discard cards, roll a die, flip a coin, do something
  and show it, a condition the map decides, or a number to record.
-->
<script lang="ts">
  import CardSelectGrid from "../cards/CardSelectGrid.svelte";
  import CoinFlip from "../dice/CoinFlip.svelte";
  import DiceRoller from "../dice/DiceRoller.svelte";
  import Banner from "../feedback/Banner.svelte";
  import Button from "../actions/Button.svelte";
  import ChecklistItem from "../inputs/ChecklistItem.svelte";
  import Stepper from "../inputs/Stepper.svelte";
  import Text from "../foundations/Text.svelte";
  import type { SizeName } from "../game/game.ts";
  import type { TextContent } from "../msg.ts";
  import type { CastCost } from "./cast.ts";
  import EvidenceCapture from "./EvidenceCapture.svelte";

  interface Props {
    cost: CastCost;
    discarded?: readonly string[];
    caption?: string;
    size?: SizeName | undefined;
    /** What the cost is for, as the title of a roll. */
    label: TextContent;
  }

  let { cost, discarded = $bindable([]), caption = $bindable(""), size, label }: Props = $props();
</script>

<div class="cost">
  {#if cost.type === "none"}
    <Text msg={{ key: "game.cast.costNone" }} role="body" />
  {:else if cost.type === "discard"}
    <CardSelectGrid
      cards={cost.cards}
      constraint={cost.constraint}
      bind:selected={discarded}
      {size}
      ineligible={cost.ineligible}
      discardMe={cost.discardMe}
    />
  {:else if cost.type === "dice"}
    <DiceRoller
      {label}
      result={cost.result}
      source={cost.source}
      rolling={cost.rolling}
      noEffectOn={cost.noEffectOn}
      onRoll={cost.onRoll}
      onEnter={cost.onEnter}
    />
  {:else if cost.type === "coin"}
    <CoinFlip {label} result={cost.result} source={cost.source} flipping={cost.flipping} onFlip={cost.onFlip} onEnter={cost.onEnter} />
  {:else if cost.type === "physical"}
    <Text msg={cost.instruction} role="body" />
    <EvidenceCapture
      requirements={cost.requirements}
      items={cost.items}
      sources={cost.sources}
      offline={cost.offline}
      bind:caption
      onPick={cost.onPick}
      onRemove={cost.onRemove}
      onRetry={cost.onRetry}
    />
  {:else if cost.type === "condition"}
    <ChecklistItem label={cost.condition.label} status={cost.condition.status} computed={cost.condition.computed} />
    {#if cost.checking === true}
      <Text msg={{ key: "game.cast.checking" }} role="callout" tone="secondary" />
    {:else if cost.condition.status === "fail"}
      <Banner tone="danger" title={{ key: "game.cast.conditionFail.title" }} body={{ key: "game.cast.conditionFail.body" }} />
    {/if}
    {#if cost.asserting === true}
      <Banner tone="warning" title={{ key: "game.cast.assert.title" }} body={{ key: "game.cast.assert.body" }} />
      {#if cost.onAssert !== undefined}
        <Button label={{ key: "game.cast.assert.action" }} variant="secondary" onPress={cost.onAssert} />
      {/if}
    {/if}
  {:else if cost.type === "number"}
    <Stepper label={cost.label} value={cost.value ?? cost.min} min={cost.min} max={cost.max} onChange={cost.onChange} />
    {#if cost.value === null}
      <Text msg={{ key: "game.cast.numberNone" }} role="callout" tone="secondary" />
    {/if}
  {/if}
</div>

<style>
  .cost {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
    inline-size: 100%;
  }
</style>
