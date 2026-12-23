<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { fixtureMessages } from "@jetlag/fixtures/messages";
  import SafeArea from "./SafeArea.svelte";
  import Surface from "./Surface.svelte";
  import Text from "./Text.svelte";

  const { Story } = defineMeta({
    title: "Foundations/SafeArea",
    component: SafeArea,
    parameters: { status: "beta" },
  });
</script>

<!--
  The shell sets the inset variables. Here a wrapper sets them, to show the
  padding: top, bottom, start and end.
-->
<Story name="Default">
  {#snippet template(args)}
    {@const { children: _children, ...props } = args}
    <div class="shell">
      <Surface tone="sunken" radius="none">
        <SafeArea {...props}>
          <Surface tone="accentContainer" padding="200">
            <Text msg={fixtureMessages.text.body} />
          </Surface>
        </SafeArea>
      </Surface>
    </div>
  {/snippet}
</Story>

<style>
  .shell {
    --wp-inset-top: var(--wp-space-1200);
    --wp-inset-bottom: var(--wp-space-800);
    --wp-inset-start: var(--wp-space-400);
    --wp-inset-end: var(--wp-space-1000);
  }
</style>
