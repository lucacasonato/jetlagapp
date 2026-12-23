<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { fixtureMessages } from "@jetlag/fixtures/messages";
  import { textControl } from "../stories.ts";
  import Heading from "./Heading.svelte";
  import Stack from "./Stack.svelte";
  import { HEADING_LEVELS, TEXT_TONES } from "./text-roles.ts";

  const { Story } = defineMeta({
    title: "Foundations/Heading",
    component: Heading,
    parameters: { status: "beta" },
    args: { msg: fixtureMessages.text.title, level: 2, tone: "primary" },
    argTypes: {
      msg: textControl,
      level: { control: "radio", options: HEADING_LEVELS },
      tone: { control: "select", options: TEXT_TONES },
    },
  });
</script>

<Story name="Default" />

<Story name="Levels">
  {#snippet template()}
    <Stack gap="300">
      {#each HEADING_LEVELS as level (level)}
        <Heading msg={fixtureMessages.text.title} {level} />
      {/each}
    </Stack>
  {/snippet}
</Story>

<Story name="Long words">
  {#snippet template()}
    <Stack gap="300">
      {#each HEADING_LEVELS as level (level)}
        <Heading msg={fixtureMessages.text.long} {level} balance />
      {/each}
    </Stack>
  {/snippet}
</Story>

<Story name="Tones">
  {#snippet template()}
    <Stack gap="200">
      {#each TEXT_TONES as tone (tone)}
        <Heading msg={fixtureMessages.text.short} level={3} {tone} />
      {/each}
    </Stack>
  {/snippet}
</Story>
