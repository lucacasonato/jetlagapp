<!--
  Casting a curse (03 §2.9.6, G14): choose, pay the cost, set it up, review
  and cast. The wizard is the design system's; this builds its cost from the
  chosen curse's plan and keeps the sheet's state in the desk, so closing and
  opening it keeps nothing and a cost that was started comes back as it was.
  A view: props in, callbacks out (V2-17).
-->
<script lang="ts">
  import {
    type CastOption,
    CurseCastFlow,
    type EvidenceItem,
    type EvidenceSource,
    userText,
  } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
  import { costOf, detailsValid, needsDetails, type BanOption } from "./cast.ts";
  import CastParams from "./CastParams.svelte";
  import type { CastFlowState, CastModel } from "./curses.ts";
  import type { StationsView } from "./types.ts";

  interface Props {
    flow: CastFlowState;
    model: CastModel;
    /** The files of the cost on their way, for the evidence step. */
    evidence: readonly EvidenceItem[];
    stations: StationsView;
    questions: readonly BanOption[];
    seekers: readonly { id: string; name: string }[];
    onSet: (patch: Partial<Omit<CastFlowState, "open" | "offline">>) => void;
    onChoose: (cardId: string | undefined) => void;
    onAssert: (id: string, on: boolean) => void;
    onRequest: (source: EvidenceSource) => void;
    onRemove: (id: string) => void;
    onRetry: (id: string) => void;
    onStart: () => void;
    onCast: () => void;
    onCancel: () => void;
  }

  const {
    flow,
    model,
    evidence,
    stations,
    questions,
    seekers,
    onSet,
    onChoose,
    onAssert,
    onRequest,
    onRemove,
    onRetry,
    onStart,
    onCast,
    onCancel,
  }: Props = $props();

  const option = $derived(model.options.find((o) => o.card.id === flow.chosen));
  const options = $derived<readonly CastOption[]>(
    model.options.map((o) => ({
      card: o.card,
      castable: o.castable.ok
        ? { ok: true as const }
        : { ok: false as const, reason: o.castable.reason },
    })),
  );
  const cost = $derived(
    option === undefined
      ? { type: "none" as const }
      : costOf(option.plan, flow, evidence, {
        set: onSet,
        onRequest,
        onRemove,
        onRetry,
        onStart,
      }, flow.sending),
  );
  const details = $derived(
    option !== undefined && needsDetails(option.plan, flow),
  );
  const preview = $derived(
    option === undefined ? undefined : {
      name: option.card.name,
      text: option.card.text,
      cost: flow.record === null ? undefined : {
        record: typeof flow.record === "string"
          ? userText(flow.record)
          : ref("game.curse.cost.recordNumber", { value: flow.record }),
      },
    },
  );
</script>

  <CurseCastFlow
    open={flow.open}
    {options}
    bind:chosen={() => flow.chosen, (value) => onChoose(value)}
    {cost}
    bind:discarded={() => flow.discarded as string[], (value) => onSet({ discarded: value })}
    bind:caption={() => flow.caption, (value) => onSet({ caption: value })}
    bind:step={() => flow.step, (value) => onSet({ step: value })}
    parameters={details && option !== undefined ? parameters : undefined}
    parametersValid={option === undefined || detailsValid(option.plan, flow)}
    {preview}
    casting={flow.sending}
    offline={flow.offline}
    failure={flow.failure?.text}
    {onCast}
    onCancel={onCancel}
  />

{#snippet parameters()}
  {#if option !== undefined}
    <CastParams
      plan={option.plan}
      {flow}
      {stations}
      {questions}
      {seekers}
      {onSet}
      {onAssert}
    />
  {/if}
{/snippet}
