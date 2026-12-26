<!--
  Story harness for Dialog: a button that opens it, and a counter of how it
  closed, so the interaction tests can check focus, Escape and the result.
-->
<script lang="ts">
  import { displayMessages, fixtureMessages, value } from "@jetlag/fixtures/messages";
  import VisuallyHidden from "../a11y/VisuallyHidden.svelte";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import Button from "../actions/Button.svelte";
  import { noop } from "../internal/actions.ts";
  import Dialog from "./Dialog.svelte";

  interface Props {
    initiallyOpen?: boolean;
    destructive?: boolean;
    dismissible?: boolean;
  }

  const { initiallyOpen = false, destructive = false, dismissible = true }: Props = $props();

  // The harness starts in the state the story asks for.
  // svelte-ignore state_referenced_locally
  let open = $state(initiallyOpen);
  let confirmed = $state(0);
</script>

<Stack gap="300" align="start">
  <Button label={displayMessages.action.open} onPress={() => (open = true)} />
  <Button label={fixtureMessages.action.ask} onPress={noop} />
  <span data-testid="confirmed"><VisuallyHidden><Text msg={value(String(confirmed))} numeric /></VisuallyHidden></span>
</Stack>

<Dialog
  bind:open
  {destructive}
  {dismissible}
  title={destructive ? displayMessages.dialog.leaveTitle : displayMessages.dialog.infoTitle}
  body={destructive ? displayMessages.dialog.leaveBody : displayMessages.dialog.infoBody}
  actions={destructive
  ? [
    { label: displayMessages.action.leave, variant: "destructive", onPress: () => (confirmed += 1) },
    { label: displayMessages.action.keep, variant: "primary", cancel: true },
  ]
  : [{ label: displayMessages.action.cancel, cancel: true }, {
    label: displayMessages.action.send,
    variant: "primary",
    onPress: () => (confirmed += 1),
  }]}
/>
