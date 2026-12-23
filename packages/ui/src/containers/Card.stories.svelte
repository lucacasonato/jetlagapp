<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { displayMessages } from "@jetlag/fixtures/messages";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import Card from "./Card.svelte";

  const { Story } = defineMeta({
    title: "Containers/Card",
    component: Card,
    parameters: { status: "beta" },
    args: { variant: "elevated" },
    argTypes: { variant: { control: "radio", options: ["elevated", "filled", "outlined"] } },
  });
</script>

<Story name="Default">
  {#snippet template(args)}
    <Card variant={args.variant ?? "elevated"}>
      <Stack gap="100">
        <Text msg={displayMessages.card.title} role="headline" as="h3" />
        <Text msg={displayMessages.card.body} tone="secondary" as="p" />
      </Stack>
    </Card>
  {/snippet}
</Story>

<!-- Every variant, plain and pressable. -->
<Story name="Matrix">
  {#snippet template()}
    <Stack gap="300">
      {#each ["elevated", "filled", "outlined"] as const as variant (variant)}
        <Card {variant}>
          <Text msg={displayMessages.card.body} as="p" />
        </Card>
        <Card {variant} onPress={() => {}}>
          <Text msg={displayMessages.card.title} role="headline" />
        </Card>
      {/each}
      <Card variant="outlined" onPress={() => {}} disabled>
        <Text msg={displayMessages.card.title} role="headline" />
      </Card>
    </Stack>
  {/snippet}
</Story>
