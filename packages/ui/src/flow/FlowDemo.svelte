<!--
  Story harness for FlowStepper: a next button that moves the flow on, so the
  tests can see the markers and the step text change. Back goes one step, and a marker of an earlier step goes to it.
-->
<script lang="ts">
  import { flowMessages, value } from "@jetlag/fixtures/messages";
  import Button from "../actions/Button.svelte";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import FlowStepper from "./FlowStepper.svelte";
  import type { FlowStep } from "./flow.ts";

  interface Props {
    start?: number;
    errorAt?: number | undefined;
    withBack?: boolean;
    /** False: the screen's top bar has the back button, so no slot. */
    backSlot?: boolean;
  }

  const { start = 0, errorAt, withBack = true, backSlot = true }: Props = $props();

  // svelte-ignore state_referenced_locally
  let current = $state(start);

  const steps = $derived<readonly FlowStep[]>([
    { id: "map", title: flowMessages.step.map },
    { id: "size", title: flowMessages.step.size },
    { id: "teams", title: flowMessages.step.teams },
    { id: "invite", title: flowMessages.step.invite },
  ].map((step, index) => index === errorAt ? { ...step, status: "error" as const } : step));
</script>

<Stack gap="300">
  <FlowStepper
    {steps}
    {current}
    {backSlot}
    onBack={withBack && current > 0 ? () => (current -= 1) : undefined}
    onStep={(index) => (current = index)}
  />
  <Stack gap="200" align="start">
    <Button
      label={flowMessages.step.next}
      onPress={() => (current = Math.min(current + 1, steps.length - 1))}
    />
    <span data-testid="current"><Text msg={value(String(current))} numeric /></span>
  </Stack>
</Stack>
