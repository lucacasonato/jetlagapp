<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import StackDemo from "./StackDemo.svelte";
  import StackScreen from "./StackScreen.svelte";

  const { Story } = defineMeta({
    title: "Navigation/StackScreen",
    component: StackScreen,
    parameters: { status: "beta" },
  });
</script>

<!--
  A stack with a large title, push and the back button. In the iOS look drag
  from the start edge to go back; the screen below slides in behind it.
-->
<Story name="Default">
  {#snippet template()}
    <StackDemo />
  {/snippet}
</Story>

<!-- Screens above the first ask "Leave this form?" before they go back. -->
<Story name="ConfirmBack">
  {#snippet template()}
    <StackDemo kind="confirm" />
  {/snippet}
</Story>

<!--
  Only the top screen is mounted, as under the app's router. A swipe or the
  back button still shows the screen below, from a copy taken at the push.
-->
<Story name="Routed">
  {#snippet template()}
    <StackDemo routed />
  {/snippet}
</Story>

<!-- The buttons send the events the Android shell forwards from predictive back. -->
<Story name="PredictiveBack">
  {#snippet template()}
    <StackDemo predictive />
  {/snippet}
</Story>
