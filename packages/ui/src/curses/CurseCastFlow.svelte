<!--
  Casting a curse (04 §5.9.9): a wizard in a large sheet with a step header.
  1. Choose a curse from the hand. One that cannot be cast shows why.
  2. Pay the cost: discard cards, roll or flip, do something and show it, a
     condition the map decides, or a number to record.
  3. Parameters, when the curse has any (the `parameters` slot).
  4. Review the card as the seekers will see it.
  Then Cast, by hold. Next stays off until the step is complete and says why.
  Back keeps the choices. Closing the sheet before Cast leaves nothing behind:
  the component sends nothing until `onCast`, and the uploads of a cancelled
  cast are discarded by the screen. Casting needs a connection (01 §8.6), so
  Cast is off while `offline`.

  It shows state it is given. The server checks the payment and decides.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import HoldToConfirm from "../actions/HoldToConfirm.svelte";
  import Button from "../actions/Button.svelte";
  import HiderCard from "../cards/HiderCard.svelte";
  import { getGameContext } from "../context/game.ts";
  import { getMessagesContext } from "../context/messages.ts";
  import { useLook } from "../context/look.ts";
  import { sessionRef } from "../context/session-messages.ts";
  import Banner from "../feedback/Banner.svelte";
  import FlowStepper from "../flow/FlowStepper.svelte";
  import type { FlowStep } from "../flow/flow.ts";
  import Text from "../foundations/Text.svelte";
  import { type SizeName, sizeName } from "../game/game.ts";
  import Sheet from "../overlays/Sheet.svelte";
  import type { TextContent } from "../msg.ts";
  import { type CastCost, type CastOption, costVerdict } from "./cast.ts";
  import CastCostStep from "./CastCostStep.svelte";
  import CurseCard from "./CurseCard.svelte";
  import type { CostRecord, CurseCondition } from "./curses.ts";

  interface Preview {
    readonly name: TextContent;
    readonly text: TextContent;
    readonly clarification?: TextContent | undefined;
    readonly cost?: CostRecord | undefined;
    readonly conditions?: readonly CurseCondition[] | undefined;
  }

  interface Props {
    open?: boolean;
    /** The curses in the hand. */
    options: readonly CastOption[];
    /** The id of the chosen card. */
    chosen?: string | undefined;
    /** The cost of the chosen curse. */
    cost: CastCost;
    /** The cards chosen to pay a discard cost. */
    discarded?: readonly string[];
    caption?: string;
    /** The index of the step. */
    step?: number;
    size?: SizeName | undefined;
    /** Whether the curse has parameters to set, and whether they are set. */
    parameters?: Snippet | undefined;
    parametersValid?: boolean;
    /** The card as the seekers will see it. */
    preview?: Preview | undefined;
    /** The cast was sent and waits for the server. */
    casting?: boolean;
    offline?: boolean;
    /** The server turned the cast down: what it said. Nothing was spent. */
    failure?: TextContent | undefined;
    onCast: () => void;
    onCancel?: (() => void) | undefined;
  }

  let {
    open = $bindable(false),
    options,
    chosen = $bindable(undefined),
    cost,
    discarded = $bindable([]),
    caption = $bindable(""),
    step = $bindable(0),
    size,
    parameters,
    parametersValid = true,
    preview,
    casting = false,
    offline = false,
    failure,
    onCast,
    onCancel,
  }: Props = $props();

  const messages = getMessagesContext();
  const game = getGameContext();
  const current = $derived<SizeName>(size ?? (game === undefined ? "medium" : sizeName(game.size)));
  const look = useLook();
  const hasParameters = $derived(parameters !== undefined);
  const steps = $derived<readonly FlowStep[]>([
    { id: "choose", title: { key: "game.cast.step.choose" } },
    { id: "pay", title: { key: "game.cast.step.pay" } },
    ...(hasParameters ? [{ id: "parameters", title: { key: "game.cast.step.parameters" } }] : []),
    { id: "review", title: { key: "game.cast.step.review" } },
  ]);
  const id = $derived(steps[Math.min(Math.max(step, 0), steps.length - 1)]?.id ?? "choose");
  const chosenOption = $derived(options.find((option) => option.card.id === chosen));
  const verdict = $derived(costVerdict(cost, discarded, current));
  const stepReason = $derived.by<TextContent | undefined>(() => {
    if (id === "choose") {
      return chosenOption === undefined
        ? { key: "game.cast.invalid.choose" }
        : chosenOption.castable.ok
        ? undefined
        : chosenOption.castable.reason;
    }
    if (id === "pay") return verdict.valid ? undefined : { key: verdict.reason };
    if (id === "parameters") return parametersValid ? undefined : { key: "game.cast.invalid.parameters" };
    return undefined;
  });
  const castReason = $derived<TextContent | undefined>(
    offline ? { key: "game.cast.offline.reason" } : undefined,
  );
</script>

<Sheet bind:open title={{ key: "game.cast.title" }} size="large" onDismiss={onCancel}>
  <div class="flow" data-step={id} data-testid="cast-sheet">
    <FlowStepper {steps} current={step} onBack={step > 0 ? () => (step -= 1) : undefined} level={2} backSlot={false} />

    {#if id === "choose"}
      {#if options.length === 0}
        <Text msg={{ key: "game.cast.noCurses" }} role="body" tone="secondary" />
      {:else}
        <ul class="choices" aria-label={messages.resolve({ key: "game.cast.chooseLabel" })}>
          {#each options as option (option.card.id)}
            <li>
              <HiderCard
                card={option.card}
                size={current}
                density="hand"
                selectable={option.castable.ok}
                state={!option.castable.ok ? "notPlayable" : chosen === option.card.id ? "selected" : "playable"}
                reason={option.castable.ok ? undefined : option.castable.reason}
                onPress={option.castable.ok ? () => (chosen = option.card.id) : undefined}
              />
            </li>
          {/each}
        </ul>
      {/if}
    {:else if id === "pay"}
      {#if chosenOption !== undefined}
        <Text msg={{ key: "game.cast.paying", params: { name: messages.resolve(chosenOption.card.name) } }} role="headline" as="h3" />
        {#if chosenOption.card.cost !== undefined && cost.type !== "physical"}
          <Text msg={chosenOption.card.cost} role="body" tone="secondary" />
        {/if}
      {/if}
      <CastCostStep {cost} bind:discarded bind:caption size={current} label={{ key: "game.cast.rollLabel" }} />
    {:else if id === "parameters"}
      {@render parameters?.()}
    {:else if preview !== undefined}
      <Text msg={{ key: "game.cast.reviewHint" }} role="callout" tone="secondary" />
      <CurseCard
        name={preview.name}
        text={preview.text}
        clarification={preview.clarification}
        cost={preview.cost}
        conditions={preview.conditions}
        state="casting"
        viewer="seeker"
        variant="full"
        framed={false}
        showState={false}
      />
    {/if}

    {#if failure !== undefined}
      <Banner tone="danger" title={{ key: "game.cast.refused.title" }} body={failure} />
    {/if}

    {#if offline && id === "review"}
      <Banner tone="warning" title={{ key: "game.cast.offline.title" }} body={{ key: "game.cast.offline.body" }} />
    {/if}

    <footer class="footer">
      {#if id !== "review"}
        <Button
          label={sessionRef("next")}
          size="lg"
          fullWidth
          disabled={stepReason !== undefined}
          disabledReason={stepReason}
          onPress={() => (step += 1)}
        />
      {:else}
        <HoldToConfirm
          label={{ key: look.value === "web" ? "game.cast.castHold" : "game.cast.cast" }}
          size="lg"
          showHint={look.value !== "web"}
          fullWidth
          disabled={casting || offline || preview === undefined}
          disabledReason={castReason}
          onConfirm={onCast}
        />
        {#if casting}
          <Text msg={{ key: "game.cast.sending" }} role="callout" tone="secondary" />
        {/if}
      {/if}
    </footer>
  </div>
</Sheet>

<style>
  .flow {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-400);
    box-sizing: border-box;
    padding: var(--wp-space-400);
  }

  .choices {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-300);
    margin: 0;
    padding: var(--wp-space-300) var(--wp-space-200) 0;
    list-style: none;
  }

  .footer {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: var(--wp-space-200);
  }
</style>
