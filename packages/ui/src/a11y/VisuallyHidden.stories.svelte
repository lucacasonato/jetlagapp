<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { fixtureMessages } from "@jetlag/fixtures/messages";
  import Icon from "../foundations/Icon.svelte";
  import Inline from "../foundations/Inline.svelte";
  import Text from "../foundations/Text.svelte";
  import VisuallyHidden from "./VisuallyHidden.svelte";

  const { Story } = defineMeta({
    title: "Accessibility/VisuallyHidden",
    component: VisuallyHidden,
    parameters: { status: "beta" },
  });
</script>

<!-- The hidden text is in the page and the accessibility tree, and takes no room. -->
<Story name="Default">
  {#snippet template()}
    <Inline gap="200" align="center">
      <Icon name="category.radar" size="lg" />
      <VisuallyHidden>
        <Text msg={fixtureMessages.icon.radar} />
      </VisuallyHidden>
    </Inline>
  {/snippet}
</Story>
