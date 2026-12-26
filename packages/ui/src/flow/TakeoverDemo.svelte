<!--
  Story harness for FullScreenTakeover: a button that opens it and a counter
  of the actions that ran, so the tests can check focus, dismissal and the
  announcement.
-->
<script lang="ts">
  import { displayMessages, flowMessages, value } from "@jetlag/fixtures/messages";
  import Button from "../actions/Button.svelte";
  import VisuallyHidden from "../a11y/VisuallyHidden.svelte";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import FullScreenTakeover from "./FullScreenTakeover.svelte";
  import type { TakeoverKind } from "./flow.ts";

  interface Props {
    kind?: TakeoverKind;
    initiallyOpen?: boolean;
    dismissible?: boolean;
  }

  const { kind = "role", initiallyOpen = false, dismissible = false }: Props = $props();

  // svelte-ignore state_referenced_locally
  let open = $state(initiallyOpen);
  let acted = $state(0);
  let dismissed = $state(0);

  const over = $derived(kind === "gameOver");
  const paused = $derived(kind === "pause");
</script>

<Stack gap="300" align="start">
  <Button label={displayMessages.action.open} onPress={() => (open = true)} />
  <span data-testid="acted"><VisuallyHidden><Text msg={value(String(acted))} numeric /></VisuallyHidden></span>
  <span data-testid="dismissed"><VisuallyHidden><Text msg={value(String(dismissed))} numeric /></VisuallyHidden></span>
</Stack>

<FullScreenTakeover
  bind:open
  {kind}
  {dismissible}
  title={over
  ? flowMessages.takeover.overTitle
  : paused
  ? flowMessages.takeover.pauseTitle
  : flowMessages.takeover.roleTitle}
  body={over
  ? flowMessages.takeover.overBody
  : paused
  ? flowMessages.takeover.pauseBody
  : flowMessages.takeover.roleBody}
  actions={paused ? [] : [{
    label: over ? flowMessages.takeover.overAction : flowMessages.takeover.roleAction,
    onPress: () => (acted += 1),
  }]}
  onDismiss={() => (dismissed += 1)}
/>
