<!--
  Asking for a correction (03 §5.13, G33): a sheet in three steps.
  1. What is wrong: the kind of correction, with who has to agree.
  2. Which one, and the new value: an answer, a curse, a run, an award, and the
     answer to set or the length of time. A computed answer says why the
     location data was wrong first (the map is the referee, V2-1).
  3. Why: the reason every player will read, then Send.
  Next stays off until the step is complete and says why. Back keeps the
  choices. The sheet sends nothing until Send; the rules judge the request and
  the other side decides. Wide windows get the side panel (`Sheet`). Views
  only (V2-17).
-->
<script lang="ts">
  import Button from "../actions/Button.svelte";
  import Banner from "../feedback/Banner.svelte";
  import FlowStepper from "../flow/FlowStepper.svelte";
  import type { FlowStep } from "../flow/flow.ts";
  import Text from "../foundations/Text.svelte";
  import Checkbox from "../inputs/Checkbox.svelte";
  import RadioGroup from "../inputs/RadioGroup.svelte";
  import SegmentedControl from "../inputs/SegmentedControl.svelte";
  import Stepper from "../inputs/Stepper.svelte";
  import TextArea from "../inputs/TextArea.svelte";
  import Sheet from "../overlays/Sheet.svelte";
  import type { TextContent } from "../msg.ts";
  import {
    MINUTES_MAX,
    optionOf,
    PROPOSAL_STEPS,
    type ProposalDraft,
    type ProposalKindOption,
    REASON_MAX,
    stepReason,
    targetOf,
  } from "./corrections.ts";

  interface Props {
    draft: ProposalDraft;
    kinds: readonly ProposalKindOption[];
    /** The request was sent and waits for the server. */
    sending?: boolean;
    offline?: boolean;
    failure?: TextContent | undefined;
    onSet: (patch: Partial<Omit<ProposalDraft, "open">>) => void;
    onSend: () => void;
    onCancel: () => void;
  }

  const { draft, kinds, sending = false, offline = false, failure, onSet, onSend, onCancel }: Props = $props();

  const steps: readonly FlowStep[] = [
    { id: "kind", title: { key: "game.corrections.step.kind" } },
    { id: "details", title: { key: "game.corrections.step.details" } },
    { id: "reason", title: { key: "game.corrections.step.reason" } },
  ];

  const step = $derived(Math.min(Math.max(draft.step, 0), PROPOSAL_STEPS.length - 1));
  const id = $derived(PROPOSAL_STEPS[step] ?? "kind");
  const option = $derived(optionOf(kinds, draft));
  const target = $derived(targetOf(kinds, draft));
  const reason = $derived(stepReason(kinds, draft, id));
  const sendReason = $derived<TextContent | undefined>(
    reason === undefined ? undefined : { key: reason },
  );

  const kindChoices = $derived(
    kinds.map((k) => ({
      value: k.id,
      label: k.label,
      description: k.targets.length === 0 ? { key: "game.corrections.invalid.noTargets" } : k.hint,
      disabled: k.targets.length === 0,
    })),
  );
  const targetChoices = $derived(
    (option?.targets ?? []).map((t) => ({ value: t.id, label: t.label, description: t.detail })),
  );
  const answerChoices = $derived(
    (target?.choices ?? []).map((c) => ({ value: c.id, label: c.label })),
  );

  const minutesLabel = (value: number): TextContent => ({
    key: "game.corrections.amount",
    params: { amount: Temporal.Duration.from({ minutes: value }) },
  });

  function pickKind(value: string): void {
    // A new kind starts its details over.
    onSet({ kind: value as ProposalDraft["kind"], target: undefined, choice: undefined, wrongInput: false });
  }

  function pickTarget(value: string): void {
    onSet({ target: value, choice: undefined, wrongInput: false });
  }

  function next(): void {
    onSet({ step: step + 1 });
  }

  function back(): void {
    onSet({ step: step - 1 });
  }

  const approval = $derived(
    option === undefined || target === undefined
      ? undefined
      : (target.approval ?? option.approval),
  );
</script>

<Sheet open={draft.open} title={{ key: "game.corrections.title" }} size="large" onDismiss={onCancel}>
  <div class="flow" data-step={id} data-testid="correction-sheet">
    <FlowStepper {steps} current={step} level={2} backSlot={false} />

    {#if id === "kind"}
      <RadioGroup
        label={{ key: "game.corrections.kind.label" }}
        options={kindChoices}
        value={draft.kind}
        onChange={pickKind}
      />
    {:else if id === "details"}
      {#if option !== undefined}
        <RadioGroup
          label={{ key: "game.corrections.target.label" }}
          options={targetChoices}
          value={draft.target}
          onChange={pickTarget}
        />
        {#if target?.choices !== undefined}
          <RadioGroup
            label={{ key: "game.corrections.choice.label" }}
            options={answerChoices}
            value={draft.choice}
            onChange={(value) => onSet({ choice: value })}
          />
        {/if}
        {#if target?.computed === true}
          <Checkbox
            label={{ key: "game.corrections.wrongInput" }}
            description={{ key: "game.corrections.wrongInput.hint" }}
            checked={draft.wrongInput}
            onChange={(checked) => onSet({ wrongInput: checked })}
          />
        {/if}
        {#if option.amount === "signed"}
          <SegmentedControl
            label={{ key: "game.corrections.direction.label" }}
            options={[
              { value: "credit", label: { key: "game.corrections.direction.credit" } },
              { value: "debit", label: { key: "game.corrections.direction.debit" } },
            ]}
            value={draft.direction}
            onChange={(value) => onSet({ direction: value === "debit" ? "debit" : "credit" })}
          />
        {/if}
        {#if option.amount !== undefined}
          <Stepper
            label={{ key: "game.corrections.amount.label" }}
            value={draft.minutes}
            min={1}
            max={MINUTES_MAX}
            step={1}
            format={minutesLabel}
            onChange={(value) => onSet({ minutes: value })}
          />
        {/if}
      {/if}
    {:else}
      <Text msg={{ key: "game.corrections.review" }} role="callout" tone="secondary" />
      <TextArea
        label={{ key: "game.corrections.reason.label" }}
        value={draft.reason}
        maxlength={REASON_MAX}
        minRows={3}
        onInput={(value) => onSet({ reason: value })}
      />
      {#if approval !== undefined}
        <Text msg={approval} role="footnote" tone="secondary" />
      {/if}
    {/if}

    {#if failure !== undefined}
      <Banner tone="danger" title={{ key: "game.corrections.refused.title" }} body={failure} />
    {/if}
    {#if offline && id === "reason"}
      <Banner tone="info" title={{ key: "game.corrections.offline.title" }} body={{ key: "game.corrections.offline.body" }} />
    {/if}

    <footer class="footer">
      {#if id !== "reason"}
        <Button
          label={{ key: "game.corrections.next" }}
          size="lg"
          fullWidth
          disabled={reason !== undefined}
          disabledReason={sendReason}
          onPress={next}
        />
      {:else}
        <Button
          label={{ key: "game.corrections.send" }}
          size="lg"
          fullWidth
          loading={sending}
          disabled={sending || reason !== undefined}
          disabledReason={sendReason}
          onPress={onSend}
        />
      {/if}
      {#if step > 0}
        <Button label={{ key: "game.corrections.back" }} variant="ghost" onPress={back} />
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

  .footer {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: var(--wp-space-200);
  }
</style>
