<!--
  Where seekers fill in and send one question (04 §5.6; 03 §5.3). It shows the
  sentence as it will be asked, the parameters that need input (a custom radar
  distance, the pins), what the question costs, and the "This question uses"
  block: the map features the answer will be computed from, with a count, a
  "show on map" action and a "What counts?" definition from the pinned map.
  The map decides what counts, so nobody has to agree on it.

  `state`: `draft` (something is missing: `incompleteReason` says what),
  `valid`, `blocked` (a curse or the size stops it: `blockedReason`), `queued`
  (composed offline, not delivered: the `delivery` slot says so) and `sending`.
  The cost shown is the public one. The hider's modifiers are not here.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import type { Length } from "@jetlag/rules";
  import Button from "../actions/Button.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import Disclosure from "../containers/Disclosure.svelte";
  import Banner from "../feedback/Banner.svelte";
  import { formatDistance } from "../format/formatters.ts";
  import Heading from "../foundations/Heading.svelte";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import Stepper from "../inputs/Stepper.svelte";
  import type { TextContent } from "../msg.ts";
  import CategoryDefinitionCard from "./CategoryDefinitionCard.svelte";
  import CategoryFeatureList from "./CategoryFeatureList.svelte";
  import { CATEGORY_NAME_KEYS, sentenceRef } from "./keys.ts";
  import QuestionCategoryIcon from "./QuestionCategoryIcon.svelte";
  import type {
    CardCost,
    CategoryDefinitionView,
    FeatureView,
    PinView,
    QuestionRef,
  } from "./questions.ts";

  interface Props {
    question: QuestionRef;
    state?: "draft" | "valid" | "blocked" | "queued" | "sending";
    incompleteReason?: TextContent | undefined;
    blockedReason?: TextContent | undefined;
    /** A custom radar distance. The stepper is in the game's units. */
    customDistance?: {
      readonly value: number;
      readonly unit: Length["unit"];
      readonly min: number;
      readonly max: number;
      readonly step: number;
    } | undefined;
    pins?: readonly PinView[];
    costPreview: { readonly cost: CardCost; readonly repetition: number };
    /** Left out of a sheet, where a hash tells a player nothing. */
    mapVersion?: string | undefined;
    /** Inside a sheet, which has its own surface and title: no frame of its own, and the send button spans the width. */
    bare?: boolean;
    /** Replaces the pin rows: one line about where the question is asked from. */
    location?: Snippet | undefined;
    /** The features the answer is computed from, nearest first. */
    uses?: {
      readonly features: readonly FeatureView[];
      readonly total: number;
      readonly definition: CategoryDefinitionView;
    } | undefined;
    delivery?: Snippet | undefined;
    /** What the question tests, on a crop of the map: above the cost and the send button. */
    preview?: Snippet | undefined;
    /** The send button, when the step is not "Ask" (the first phase of a thermometer starts it). */
    sendLabel?: TextContent | undefined;
    onDistanceChange?: ((value: number) => void) | undefined;
    /** Place a pin of this kind from the current fix, or by hand. */
    onPlacePin?: ((kind: PinView["kind"]) => void) | undefined;
    onShowOnMap?: (() => void) | undefined;
    onSend: () => void;
    onCancel?: (() => void) | undefined;
  }

  const {
    question,
    state = "draft",
    incompleteReason,
    blockedReason,
    customDistance,
    pins = [],
    costPreview,
    mapVersion,
    bare = false,
    location,
    uses,
    delivery,
    preview,
    sendLabel,
    onDistanceChange,
    onPlacePin,
    onShowOnMap,
    onSend,
    onCancel,
  }: Props = $props();

  const messages = getMessagesContext();
  const sentence = $derived(sentenceRef((ref) => messages.resolve(ref), question));
  const needed: readonly PinView["kind"][] = $derived(question.category === "thermometer" ? ["start", "end"] : ["ask"]);
  const pinOf = (kind: PinView["kind"]) => pins.find((pin) => pin.kind === kind);
  const disabled = $derived(state === "draft" || state === "blocked" || state === "queued");
  const reason = $derived(state === "blocked" ? blockedReason : state === "draft" ? incompleteReason : undefined);
  const cost = $derived({ key: "ask.composer.cost", params: { draw: costPreview.cost.draw, keep: costPreview.cost.keep } });
  const repeat = $derived(
    costPreview.repetition > 1
      ? { key: "ask.composer.repeat", params: { times: costPreview.repetition } }
      : undefined,
  );
  const PIN_KEYS = {
    ask: "ask.composer.pinAsk",
    start: "ask.composer.pinStart",
    end: "ask.composer.pinEnd",
  } as const;
  const PLACE_KEYS = {
    ask: "ask.composer.placeAsk",
    start: "ask.composer.placeStart",
    end: "ask.composer.placeEnd",
  } as const;
  const SET_KEYS = {
    ask: "ask.composer.setAsk",
    start: "ask.composer.setStart",
    end: "ask.composer.setEnd",
  } as const;
</script>

<section class="composer" data-bare={bare || undefined} data-state={state} data-category={question.category} aria-label={messages.resolve({ key: "ask.composer.label" })}>
  <header class="head">
    <QuestionCategoryIcon category={question.category} size="md" />
    <Heading level={2} msg={{ key: CATEGORY_NAME_KEYS[question.category] }} />
  </header>

  <Text msg={sentence} role="cardTitle" as="p" />

  {#if customDistance !== undefined}
    <Stepper
      label={{ key: "ask.composer.distance" }}
      value={customDistance.value}
      min={customDistance.min}
      max={customDistance.max}
      step={customDistance.step}
      format={(value) => ({ key: "ask.composer.distanceValue", params: { value: formatDistance(messages.formatContext, { unit: customDistance.unit, value } as Length) } })}
      disabled={state === "sending" || state === "queued"}
      onChange={onDistanceChange}
    />
  {/if}

  {#if location !== undefined}
    {@render location()}
  {:else}
  <ul class="pins">
    {#each needed as kind (kind)}
      <li class="pin" data-set={pinOf(kind) !== undefined || undefined}>
        <Icon name="ui.locationPin" size="sm" />
        <Text msg={{ key: pinOf(kind) === undefined ? PLACE_KEYS[kind] : pinOf(kind)?.manual === true ? SET_KEYS[kind] : PIN_KEYS[kind] }} role="callout" />
        {#if onPlacePin !== undefined && state !== "queued" && state !== "sending"}
          <Button
            label={{ key: pinOf(kind) === undefined ? "ask.composer.place" : "ask.composer.move" }}
            variant="tertiary"
            onPress={() => onPlacePin(kind)}
          />
        {/if}
      </li>
    {/each}
  </ul>
  {/if}

  {#if uses !== undefined}
    <div class="uses" role="group" aria-label={messages.resolve({ key: "ask.composer.uses" })}>
      <Heading level={3} msg={{ key: "ask.composer.uses" }} />
      <CategoryFeatureList items={uses.features} total={uses.total} variant="compact" onShowOnMap={onShowOnMap === undefined ? undefined : () => onShowOnMap()} />
      <Disclosure title={{ key: "ask.composer.whatCounts" }} level={4}>
        <CategoryDefinitionCard definition={uses.definition} variant="compact" />
      </Disclosure>
    </div>
  {/if}

  {#if preview !== undefined}
    {@render preview()}
  {/if}

  <div class="cost">
    <Text msg={cost} role="bodyStrong" numeric />
    {#if repeat !== undefined}
      <Text msg={repeat} role="label" tone="warning" numeric />
    {/if}
    {#if mapVersion !== undefined}
      <Text msg={{ key: "ask.composer.mapVersion", params: { version: mapVersion } }} role="caption" tone="secondary" numeric />
    {/if}
  </div>

  {#if state === "blocked" && blockedReason !== undefined}
    <Banner tone="warning" title={blockedReason} />
  {/if}

  {#if state === "queued" && delivery !== undefined}
    {@render delivery()}
  {/if}

  <div class="actions">
    <Button
      label={sendLabel ?? { key: "ask.composer.send" }}
      size="lg"
      fullWidth={bare}
      {disabled}
      disabledReason={reason}
      loading={state === "sending"}
      onPress={onSend}
    />
    {#if onCancel !== undefined}
      <Button label={{ key: "ask.composer.cancel" }} variant="tertiary" onPress={onCancel} />
    {/if}
  </div>
</section>

<style>
  .composer {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
    box-sizing: border-box;
    padding: var(--wp-space-400);
    border: var(--wp-border-frame-card) solid var(--wp-sys-border-strong);
    border-radius: var(--wp-shape-badge-outer-radius);
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-text-primary);
  }

  .composer[data-bare] {
    padding: 0;
    border: 0;
    border-radius: 0;
    background: transparent;
  }

  .composer[data-bare] .actions {
    flex-direction: column;
    align-items: stretch;
  }

  .composer[data-bare] .uses {
    padding: 0;
    background: transparent;
  }

  /* The disclosure row lines up with the text above it. */
  .composer[data-bare] .uses :global(.trigger),
  .composer[data-bare] .uses :global(.content) {
    padding-inline: 0;
  }

  .composer[data-state="queued"] {
    border-style: dashed;
    border-color: var(--wp-sys-status-pending-outline);
  }

  .head {
    display: flex;
    align-items: center;
    gap: var(--wp-space-300);
  }

  .pins {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-100);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .pin {
    display: flex;
    align-items: center;
    gap: var(--wp-space-200);
  }

  .uses {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    padding: var(--wp-space-300);
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-surface-sunken);
  }

  .cost {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--wp-space-100) var(--wp-space-300);
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-200);
  }
</style>
