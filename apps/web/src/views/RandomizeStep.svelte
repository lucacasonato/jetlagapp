<!--
  The seekers' part of a Randomize (01 §4.6): the number the die showed, or
  the distance of a radar question they choose. Nothing else moves while it
  waits. A view: props in, callbacks out (V2-17).
-->
<script lang="ts">
  import {
    Banner,
    Button,
    formatDistance,
    getMessagesContext,
    Stepper,
    Text,
  } from "@jetlag/ui";
  import type { Length } from "@jetlag/rules";
  import { ref } from "../lib/screens.ts";
  import type { RandomizeStepView } from "./answer.ts";

  interface Props {
    step: RandomizeStepView;
    onRoll: (roll: number) => void;
    onRadius: (value: number) => void;
    onSendRadius: () => void;
  }

  const { step, onRoll, onRadius, onSendRadius }: Props = $props();

  const messages = getMessagesContext();
  let roll = $state(1);
</script>

<section class="step" data-testid="randomize-step" data-kind={step.kind}>
  {#if step.kind === "roll"}
    <Text msg={ref("game.answer.step.rollTitle")} role="cardTitle" as="h3" />
    <Text
      msg={ref("game.answer.step.rollBody", { faces: step.faces })}
      role="callout"
      tone="secondary"
      as="p"
    />
    <Stepper
      label={ref("game.answer.step.rollLabel")}
      value={roll}
      min={1}
      max={step.faces}
      disabled={step.sending}
      onChange={(value) => (roll = value)}
    />
    <Button
      label={ref("game.answer.step.rollSend")}
      size="hero"
      fullWidth
      loading={step.sending}
      onPress={() => onRoll(roll)}
    />
  {:else}
    <Text msg={ref("game.answer.step.radiusTitle")} role="cardTitle" as="h3" />
    <Text
      msg={ref("game.answer.step.radiusBody")}
      role="callout"
      tone="secondary"
      as="p"
    />
    <Stepper
      label={ref("game.answer.step.radiusLabel")}
      value={step.distance.value}
      min={step.distance.min}
      max={step.distance.max}
      step={step.distance.step}
      format={(value) =>
      ref("game.answer.step.radiusValue", {
        value: formatDistance(messages.formatContext, {
          unit: step.distance.unit,
          value,
        } as Length),
      })}
      disabled={step.sending}
      onChange={onRadius}
    />
    <Button
      label={ref("game.answer.step.radiusSend")}
      size="hero"
      fullWidth
      loading={step.sending}
      onPress={onSendRadius}
    />
  {/if}
  {#if step.notice !== undefined}
    <Banner tone="warning" title={ref("game.answer.notice.title")} body={step.notice} />
  {/if}
</section>

<style>
  .step {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
  }
</style>
