<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { displayMessages } from "@jetlag/fixtures/messages";
  import Icon from "../foundations/Icon.svelte";
  import Inline from "../foundations/Inline.svelte";
  import Badge from "./Badge.svelte";

  const { Story } = defineMeta({
    title: "Display/Badge",
    component: Badge,
    parameters: { status: "beta" },
    args: { count: 3, max: 99, dot: false, tone: "accent", showZero: false },
    argTypes: {
      count: { control: "number" },
      max: { control: "number" },
      dot: { control: "boolean" },
      tone: { control: "radio", options: ["accent", "danger", "neutral"] },
      showZero: { control: "boolean" },
    },
  });
</script>

<Story name="Default" />

<!-- Counts, the cap, zero, a dot with its name, and a badge on an icon. -->
<Story name="Matrix">
  {#snippet template()}
    <Inline gap="400" align="center">
      <Badge count={1} />
      <Badge count={42} tone="danger" />
      <Badge count={120} tone="neutral" />
      <Badge count={0} showZero />
      <Badge count={0} />
      <Badge dot label={displayMessages.unread.text} />
      <span class="host">
        <Icon name="card.curse" size="lg" />
        <span class="corner"><Badge count={7} tone="danger" /></span>
      </span>
    </Inline>
  {/snippet}
</Story>

<style>
  .host {
    position: relative;
    display: inline-flex;
  }

  .corner {
    position: absolute;
    inset-block-start: calc(var(--wp-space-100) * -1);
    inset-inline-end: calc(var(--wp-space-200) * -1);
  }
</style>
