<!--
  Story harness for CoachMark: the element it points at, a way to show it, a
  button elsewhere on the page that must stay reachable while it is open, and
  counters for how it was left and for the anchor's own action. The anchor
  does what the hint says it does (it opens the status sheet), and the
  counters are for the tests and are not drawn.
-->
<script lang="ts">
  import { displayMessages, flowMessages, value } from "@jetlag/fixtures/messages";
  import VisuallyHidden from "../a11y/VisuallyHidden.svelte";
  import Button from "../actions/Button.svelte";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import Sheet from "../overlays/Sheet.svelte";
  import CoachMark from "./CoachMark.svelte";

  interface Props {
    initiallyOpen?: boolean;
    tour?: boolean;
  }

  const { initiallyOpen = false, tour = false }: Props = $props();

  // svelte-ignore state_referenced_locally
  let open = $state(initiallyOpen);
  let anchor = $state<HTMLElement>();
  let step = $state(1);
  let dismissed = $state(0);
  let others = $state(0);
  let status = $state(0);
  let statusOpen = $state(false);
</script>

<Stack gap="400" align="start">
  <Button label={displayMessages.action.share} onPress={() => (others += 1)} />
  <Button label={displayMessages.action.open} onPress={() => (open = true)} />
  <VisuallyHidden>
    <span data-testid="step"><Text msg={value(String(step))} numeric /></span>
    <span data-testid="dismissed"><Text msg={value(String(dismissed))} numeric /></span>
    <span data-testid="others"><Text msg={value(String(others))} numeric /></span>
    <span data-testid="status"><Text msg={value(String(status))} numeric /></span>
  </VisuallyHidden>
  <!-- Last, so what it covers is only empty space. -->
  <span bind:this={anchor} class="anchor">
    <Button
      label={flowMessages.coach.anchor}
      onPress={() => {
        status += 1;
        open = false;
        statusOpen = true;
      }}
    />
  </span>
</Stack>

<CoachMark
  bind:open
  {anchor}
  title={step === 1 ? flowMessages.coach.title : flowMessages.coach.titleTwo}
  body={step === 1 ? flowMessages.coach.body : flowMessages.coach.bodyTwo}
  step={tour ? { current: step, total: 2 } : undefined}
  onNext={tour ? () => (step += 1) : undefined}
  onDismiss={() => (dismissed += 1)}
/>

<Sheet bind:open={statusOpen} title={flowMessages.coach.title} size="fit">
  <Text msg={flowMessages.coach.body} as="p" />
</Sheet>

<style>
  .anchor {
    display: inline-flex;
  }
</style>
