<!--
  Story harness for Dialog: a button that opens it, and a counter of how it
  closed, so the interaction tests can check focus, Escape and the result.
-->
<script lang="ts">
  import { displayMessages, fixtureMessages, value } from "@jetlag/fixtures/messages";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import ActionButton from "../internal/ActionButton.svelte";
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
  <ActionButton label={displayMessages.action.open} onPress={() => (open = true)} />
  <ActionButton label={fixtureMessages.action.ask} />
  <span data-testid="confirmed"><Text msg={value(String(confirmed))} numeric /></span>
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
