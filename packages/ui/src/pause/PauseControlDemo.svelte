<!--
  Story harness for PauseControl: a pretend server. With `offline`, the pause is
  never received: after "Pause now" the control says so. "Back online" lets
  the retry through. The result is written out for the tests.
-->
<script lang="ts">
  import { value } from "@jetlag/fixtures/messages";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import PauseControl from "./PauseControl.svelte";
  import type { GamePauseReason } from "./pause.ts";

  interface Props {
    offline?: boolean;
  }

  const { offline = false }: Props = $props();

  let status = $state<"idle" | "sending" | "notDelivered" | "rejected">("idle");
  let sent = $state("none");
  let tries = $state(0);

  function pause(reason: GamePauseReason, note: string | undefined): void {
    sent = `${reason}|${note ?? ""}`;
    tries += 1;
    status = offline ? "notDelivered" : "idle";
  }
</script>

<Stack gap="300">
  <PauseControl {status} onPause={pause} onRetry={() => (tries += 1)} />
  <span data-testid="pause-result"><Text msg={value(`${sent}|${tries}`)} role="footnote" tone="secondary" numeric /></span>
</Stack>
