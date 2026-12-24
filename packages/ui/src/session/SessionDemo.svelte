<!--
  Story harness for the session components: the return bar or the sharing
  pill with a count of its presses, so the tests can see that each one
  reports a press.
-->
<script lang="ts">
  import { digitalTime, value } from "@jetlag/fixtures/messages";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import { userText } from "../msg.ts";
  import LocationSharingPill from "./LocationSharingPill.svelte";
  import ReturnToGameBar from "./ReturnToGameBar.svelte";
  import type { ReturnState, SharingState } from "./session.ts";

  interface Props {
    part: "bar" | "pill";
    returnState?: ReturnState;
    sharing?: SharingState;
    pendingQuestion?: boolean;
    pendingDelivery?: boolean;
  }

  const {
    part,
    returnState = "live",
    sharing = "sharing",
    pendingQuestion = false,
    pendingDelivery = false,
  }: Props = $props();

  let presses = $state(0);
</script>

<Stack gap="300" align="start">
  {#if part === "bar"}
    <ReturnToGameBar
      game={userText("Testhaven S-Bahn")}
      state={returnState}
      clock={digitalTime(Temporal.Duration.from("PT1H12M4S"))}
      {pendingQuestion}
      {pendingDelivery}
      onPress={() => (presses += 1)}
    />
  {:else}
    <LocationSharingPill
      state={sharing}
      age={Temporal.Duration.from("PT4M")}
      onPress={() => (presses += 1)}
    />
  {/if}
  <span data-testid="presses"><Text msg={value(String(presses))} numeric /></span>
</Stack>
