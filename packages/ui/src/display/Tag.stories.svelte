<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { displayMessages } from "@jetlag/fixtures/messages";
  import Inline from "../foundations/Inline.svelte";
  import Tag from "./Tag.svelte";

  const { Story } = defineMeta({
    title: "Display/Tag",
    component: Tag,
    parameters: { status: "beta" },
    args: { label: displayMessages.tag.expansion, tone: "neutral" },
    argTypes: {
      tone: {
        control: "select",
        options: ["neutral", "accent", "info", "success", "warning", "danger"],
      },
    },
  });
</script>

<Story name="Default" />

<!-- Every tone, with and without an icon, and a label that is too long. -->
<Story name="Matrix">
  {#snippet template()}
    <Inline gap="200">
      <Tag label={displayMessages.tag.expansion} />
      <Tag label={displayMessages.tag.expansion} tone="accent" />
      <Tag label={displayMessages.tag.computed} tone="info" icon="ui.info" />
      <Tag label={displayMessages.tag.computed} tone="success" icon="ui.check" />
      <Tag label={displayMessages.tag.asserted} tone="warning" icon="ui.warning" />
      <Tag label={displayMessages.tag.asserted} tone="danger" icon="ui.error" />
      <Tag label={displayMessages.tag.long} icon="card.curse" />
    </Inline>
  {/snippet}
</Story>
