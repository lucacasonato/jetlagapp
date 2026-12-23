<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { fixtureMessages } from "@jetlag/fixtures/messages";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import LiveRegion from "./LiveRegion.svelte";

  const { Story } = defineMeta({
    title: "Accessibility/LiveRegion",
    component: LiveRegion,
    parameters: { status: "beta" },
    args: { politeness: "polite", atomic: false },
    argTypes: {
      politeness: { control: "radio", options: ["polite", "assertive"] },
      atomic: { control: "boolean" },
    },
  });
</script>

<Story name="Default">
  {#snippet template(args)}
    {@const { children: _children, ...props } = args}
    <LiveRegion {...props}>
      <Text msg={fixtureMessages.announce.overdue} />
    </LiveRegion>
  {/snippet}
</Story>

<Story name="Both politeness levels">
  {#snippet template()}
    <Stack gap="200">
      <LiveRegion politeness="polite">
        <Text msg={fixtureMessages.text.short} />
      </LiveRegion>
      <LiveRegion politeness="assertive">
        <Text msg={fixtureMessages.announce.overdue} tone="danger" />
      </LiveRegion>
    </Stack>
  {/snippet}
</Story>
