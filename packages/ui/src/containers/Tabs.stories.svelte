<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { displayMessages } from "@jetlag/fixtures/messages";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import Tabs from "./Tabs.svelte";

  const items = [
    { id: "hand", label: displayMessages.tab.hand, badge: 3 },
    { id: "discard", label: displayMessages.tab.discard, icon: "card.curse" as const },
    { id: "asked", label: displayMessages.tab.asked },
  ];

  const { Story } = defineMeta({
    title: "Containers/Tabs",
    component: Tabs,
    parameters: { status: "beta" },
    args: { variant: "primary" },
    argTypes: { variant: { control: "radio", options: ["primary", "secondary"] } },
  });
</script>

<!-- Tabs with panels. The interaction tests use the arrow keys here. -->
<Story name="Default">
  {#snippet template(args)}
    <Tabs {items} variant={args.variant ?? "primary"} label={displayMessages.tab.hand}>
      {#snippet panel()}
        <Text msg={displayMessages.card.body} as="p" />
      {/snippet}
    </Tabs>
  {/snippet}
</Story>

<Story name="Matrix">
  {#snippet template()}
    <Stack gap="600">
      <Tabs {items} value="discard" />
      <Tabs {items} variant="secondary" />
      <Tabs
        items={[
          { id: "a", label: displayMessages.tab.long },
          { id: "b", label: displayMessages.tab.long },
          { id: "c", label: displayMessages.tab.hand },
        ]}
      />
    </Stack>
  {/snippet}
</Story>
