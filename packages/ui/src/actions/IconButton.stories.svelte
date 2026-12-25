<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { fixtureMessages } from "@jetlag/fixtures/messages";
  import { controlMessages } from "@jetlag/fixtures/controls-messages";
  import Counted from "../harness/Counted.svelte";
  import Stateful from "../harness/Stateful.svelte";
  import Grid from "../foundations/Grid.svelte";
  import Inline from "../foundations/Inline.svelte";
  import Stack from "../foundations/Stack.svelte";
  import IconButton from "./IconButton.svelte";

  const VARIANTS = ["standard", "filled", "tonal", "outlined"] as const;

  const { Story } = defineMeta({
    title: "Primitives/IconButton",
    component: IconButton,
    parameters: { status: "beta" },
    args: { variant: "standard", size: "md" },
    argTypes: {
      variant: { control: "select", options: VARIANTS },
      size: { control: "radio", options: ["md", "lg"] },
    },
  });
</script>

<!-- The label is the name, and the tooltip on hover and focus. -->
<Story name="Default">
  {#snippet template(args)}
    {@const { onPress: _onPress, label: _label, icon: _icon, ...props } = args}
    <Counted>
      {#snippet children(press)}
        <IconButton {...props} icon="category.photo" label={controlMessages.action.takePhoto} onPress={press} />
      {/snippet}
    </Counted>
  {/snippet}
</Story>

<Story name="Matrix">
  {#snippet template()}
    <Grid columns={4} gap="400">
      {#each VARIANTS as variant (variant)}
        <Stack gap="200" align="start">
          <IconButton {variant} icon="category.radar" label={fixtureMessages.icon.radar} onPress={() => {}} />
          <IconButton {variant} selected icon="category.radar" label={fixtureMessages.icon.radar} onPress={() => {}} />
          <IconButton {variant} disabled icon="category.radar" label={fixtureMessages.icon.radar} onPress={() => {}} />
          <IconButton {variant} loading icon="category.radar" label={fixtureMessages.icon.radar} onPress={() => {}} />
          <IconButton {variant} size="lg" icon="card.curse" label={fixtureMessages.icon.curse} onPress={() => {}} />
        </Stack>
      {/each}
    </Grid>
  {/snippet}
</Story>

<!-- Off and on, in every variant: they must not be mistaken for each other or for hover. -->
<Story name="Toggle states">
  {#snippet template()}
    <Grid columns={4} gap="400">
      {#each VARIANTS as variant (variant)}
        <Stack gap="200" align="start">
          <IconButton {variant} selected={false} icon="card.powerup" label={fixtureMessages.icon.powerup} onPress={() => {}} />
          <IconButton {variant} selected icon="card.powerup" label={fixtureMessages.icon.powerup} onPress={() => {}} />
        </Stack>
      {/each}
    </Grid>
  {/snippet}
</Story>

<!-- A toggle: `selected` is the state. -->
<Story name="Toggle">
  {#snippet template()}
    <Stateful initial={false} show={(on) => (on ? "on" : "off")}>
      {#snippet children(box)}
        <Inline gap="200">
          <IconButton
            variant="tonal"
            icon="card.powerup"
            label={fixtureMessages.icon.powerup}
            selected={box.value}
            onPress={() => (box.value = !box.value)}
          />
        </Inline>
      {/snippet}
    </Stateful>
  {/snippet}
</Story>
