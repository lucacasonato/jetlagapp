<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { fixtureMessages } from "@jetlag/fixtures/messages";
  import LookProvider from "../providers/LookProvider.svelte";
  import Icon from "./Icon.svelte";
  import Inline from "./Inline.svelte";
  import Pressable from "./Pressable.svelte";
  import PressableCounter from "./PressableCounter.svelte";
  import Stack from "./Stack.svelte";

  const { Story } = defineMeta({
    title: "Foundations/Pressable",
    component: Pressable,
    parameters: { status: "beta" },
  });
</script>

<!-- A press counter. The interaction tests press it with the mouse and the keyboard. -->
<Story name="Default">
  {#snippet template()}
    <PressableCounter label={fixtureMessages.action.ask} />
  {/snippet}
</Story>

<!-- Every state. The visual baseline. -->
<Story name="States">
  {#snippet template()}
    <Stack gap="300" align="start">
      <PressableCounter label={fixtureMessages.action.ask} />
      <PressableCounter label={fixtureMessages.action.ask} pressed={true} />
      <PressableCounter label={fixtureMessages.action.ask} busy />
      <PressableCounter label={fixtureMessages.action.ask} disabled />
      <PressableCounter
        label={fixtureMessages.action.ask}
        disabled
        disabledReason={fixtureMessages.reason.pending}
      />
    </Stack>
  {/snippet}
</Story>

<!-- A press feels different in each look: a fade, a ripple, a tint. -->
<Story name="Looks">
  {#snippet template()}
    <Stack gap="300" align="start">
      {#each ["ios", "android", "web"] as const as look (look)}
        <LookProvider {look}>
          <PressableCounter label={fixtureMessages.action.ask} />
        </LookProvider>
      {/each}
    </Stack>
  {/snippet}
</Story>

<!-- No visible text: the name is the label. The hit area is still 48 px. -->
<Story name="Icon only">
  {#snippet template()}
    <Inline gap="300">
      <Pressable label={fixtureMessages.icon.radar} radius="pill">
        <Icon name="category.radar" size="md" />
      </Pressable>
      <Pressable label={fixtureMessages.icon.curse} radius="pill" disabled>
        <Icon name="card.curse" size="md" />
      </Pressable>
    </Inline>
  {/snippet}
</Story>

<Story name="Long label">
  {#snippet template()}
    <PressableCounter label={fixtureMessages.action.long} />
  {/snippet}
</Story>
