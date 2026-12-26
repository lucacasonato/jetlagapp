<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import Toast from "./Toast.svelte";
  import ToastDemo from "./ToastDemo.svelte";
  import ToastHost from "./ToastHost.svelte";
  import ToastMatrix from "./ToastMatrix.svelte";
  import ToastStackDemo from "./ToastStackDemo.svelte";

  const { Story } = defineMeta({
    title: "Feedback/Toast",
    component: Toast,
    parameters: { status: "beta" },
  });
</script>

<!-- Every tone, with and without an action and a dismiss button. The visual baseline. -->
<Story name="Matrix">
  {#snippet template()}
    <ToastMatrix />
  {/snippet}
</Story>

<!-- Three toasts at once, one with an action and a long message. -->
<Story name="Stacked">
  {#snippet template()}
    <div class="shell">
      <ToastHost>
        <ToastStackDemo />
      </ToastHost>
    </div>
  {/snippet}
</Story>

<!-- Live: press a button to show a toast through the host. -->
<Story name="Host">
  {#snippet template()}
    <div class="shell">
      <ToastHost>
        <ToastDemo />
      </ToastHost>
    </div>
  {/snippet}
</Story>

<style>
  /* A toast host belongs to the app root, so it keeps to the safe areas the
     gallery frame gives the root. Story content sits inside the frame's
     screen, which has none of its own. */
  .shell {
    display: contents;
    --wp-inset-top: var(--wp-frame-inset-top, 0px);
    --wp-inset-bottom: var(--wp-frame-inset-bottom, 0px);
  }
</style>
