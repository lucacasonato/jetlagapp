<!--
  Story harness for Toast: every tone, with and without an action and a
  dismiss button, in the lane the look puts toasts in (iOS centred, Android
  full width, web at the end), so the stack reads as it does in the app.
-->
<script lang="ts">
  import { displayMessages } from "@jetlag/fixtures/messages";
  import { getThemeContext } from "../context/theme.ts";
  import Toast from "./Toast.svelte";
  import { FEEDBACK_TONES } from "./tone.ts";

  const theme = getThemeContext();
</script>

<div class="lane" data-look={theme.look}>
  {#each FEEDBACK_TONES as tone (tone)}
    <Toast msg={displayMessages.toast.saved} {tone} />
  {/each}
  <Toast
    msg={displayMessages.toast.answerQueued}
    action={{ label: displayMessages.action.undo }}
    onDismiss={() => {}}
  />
  <Toast msg={displayMessages.toast.failed} tone="danger" onDismiss={() => {}} />
  <Toast
    msg={displayMessages.toast.answerQueued}
    tone="warning"
    action={{ label: displayMessages.action.undo }}
    onDismiss={() => {}}
  />
</div>

<style>
  .lane {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    align-items: flex-end;
  }

  .lane[data-look="ios"] {
    align-items: center;
  }

  .lane[data-look="android"] {
    align-items: center;
  }
</style>
