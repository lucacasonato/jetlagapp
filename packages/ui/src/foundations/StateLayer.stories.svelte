<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { fixtureMessages } from "@jetlag/fixtures/messages";
  import Inline from "./Inline.svelte";
  import Pressable from "./Pressable.svelte";
  import Stack from "./Stack.svelte";
  import StateLayerDemo from "./StateLayerDemo.svelte";
  import Text from "./Text.svelte";

  const { Story } = defineMeta({
    title: "Foundations/StateLayer",
    parameters: { status: "beta" },
  });
</script>

<!--
  The state layer is what Pressable uses for hover, press and the Android
  ripple. `<StateLayer />` (StateLayer.svelte, controller in state-layer.ts) is
  its own component, for components that are not a Pressable: Switch, Checkbox, Radio, Segmented,
  Tabs, Menu, Accordion, list rows. It fills the host's own shape: a rectangle,
  a chip and a pill below, and a pill-shaped Pressable. iOS dims, Android
  ripples from the pointer, the web tints. Hover and press them to see.
-->
<Story name="Shapes">
  {#snippet template()}
    <Stack gap="300" align="start">
      <Text msg={fixtureMessages.action.ask} role="caption" tone="secondary" />
      <Inline gap="300" align="center" wrap>
        <StateLayerDemo label={fixtureMessages.action.ask} shape="rect" />
        <StateLayerDemo label={fixtureMessages.action.ask} shape="chip" />
        <StateLayerDemo label={fixtureMessages.action.ask} shape="pill" />
        <StateLayerDemo label={fixtureMessages.action.ask} shape="pill" disabled />
        <span class="pill">
          <Pressable radius="pill" hitSlop="outset" onPress={() => {}}>
            <span class="face"><Text msg={fixtureMessages.action.ask} role="label" tone="inherit" /></span>
          </Pressable>
        </span>
      </Inline>
    </Stack>
  {/snippet}
</Story>

<style>
  .pill {
    display: inline-flex;
    border-radius: var(--wp-radius-pill);
    background: var(--wp-accent-container);
    color: var(--wp-on-accent-container);
    --wp-pressable-fg: var(--wp-on-accent-container);
  }

  .face {
    padding: var(--wp-space-100) var(--wp-space-400);
  }
</style>
