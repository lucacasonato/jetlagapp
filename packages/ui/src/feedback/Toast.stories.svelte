<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { displayMessages } from "@jetlag/fixtures/messages";
  import Stack from "../foundations/Stack.svelte";
  import Toast from "./Toast.svelte";
  import ToastDemo from "./ToastDemo.svelte";
  import ToastHost from "./ToastHost.svelte";
  import { FEEDBACK_TONES } from "./tone.ts";

  const { Story } = defineMeta({
    title: "Feedback/Toast",
    component: Toast,
    parameters: { status: "beta" },
  });
</script>

<!-- Every tone, with and without an action and a dismiss button. The visual baseline. -->
<Story name="Matrix">
  {#snippet template()}
    <Stack gap="300" align="start">
      {#each FEEDBACK_TONES as tone (tone)}
        <Toast msg={displayMessages.toast.saved} {tone} />
      {/each}
      <Toast
        msg={displayMessages.toast.answerQueued}
        action={{ label: displayMessages.action.undo }}
        onDismiss={() => {}}
      />
      <Toast msg={displayMessages.toast.failed} tone="danger" onDismiss={() => {}} />
    </Stack>
  {/snippet}
</Story>

<!-- Live: press a button to show a toast through the host. -->
<Story name="Host">
  {#snippet template()}
    <ToastHost>
      <ToastDemo />
    </ToastHost>
  {/snippet}
</Story>
