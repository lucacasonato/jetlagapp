<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { EDGE_CASE_NAMES } from "@jetlag/fixtures";
  import { fixtureMessages, station, waiting } from "@jetlag/fixtures/messages";
  import { userText } from "../msg.ts";
  import { textControl } from "../stories.ts";
  import Stack from "./Stack.svelte";
  import Text from "./Text.svelte";
  import { TEXT_ROLES, TEXT_TONES } from "./text-roles.ts";

  const { Story } = defineMeta({
    title: "Foundations/Text",
    component: Text,
    parameters: { status: "beta" },
    args: {
      msg: fixtureMessages.text.body,
      role: "body",
      tone: "primary",
      numeric: false,
      balance: false,
      as: "p",
    },
    argTypes: {
      msg: textControl,
      role: { control: "select", options: TEXT_ROLES },
      tone: { control: "select", options: TEXT_TONES },
      numeric: { control: "boolean" },
      balance: { control: "boolean" },
      uppercase: { control: "boolean" },
      maxLines: { control: "number" },
    },
  });
</script>

<Story name="Default" />

<!-- Every role, in the tone it is usually set in. The visual baseline. -->
<Story name="Roles">
  {#snippet template()}
    <Stack gap="300">
      {#each TEXT_ROLES as role (role)}
        <Text msg={fixtureMessages.text.short} {role} as="div" />
      {/each}
    </Stack>
  {/snippet}
</Story>

<Story name="Tones">
  {#snippet template()}
    <Stack gap="200">
      {#each TEXT_TONES as tone (tone)}
        <Text msg={fixtureMessages.text.title} {tone} role="bodyStrong" as="div" />
      {/each}
    </Stack>
  {/snippet}
</Story>

<!-- {#b} and {#i} in a message render as bold and italic. -->
<Story name="Markup">
  {#snippet template()}
    <Text msg={fixtureMessages.text.markup} as="p" />
  {/snippet}
</Story>

<!-- German compound words wrap instead of overflowing. -->
<Story name="Long words">
  {#snippet template()}
    <Stack gap="300">
      <Text msg={fixtureMessages.text.long} as="p" />
      <Text msg={fixtureMessages.text.long} role="title2" as="p" />
      <Text msg={fixtureMessages.text.long} role="cardTitle" as="p" />
    </Stack>
  {/snippet}
</Story>

<!-- Names in every script. User text isolates itself from the text around it. -->
<Story name="User text">
  {#snippet template()}
    <Stack gap="200">
      {#each EDGE_CASE_NAMES as { name } (name)}
        <Text msg={userText(name)} as="div" maxLines={2} />
      {/each}
      <Text msg={station(EDGE_CASE_NAMES[4]?.name ?? "")} as="div" />
    </Stack>
  {/snippet}
</Story>

<!-- Numbers stay left to right and keep their width in right-to-left text. -->
<Story name="Numeric">
  {#snippet template()}
    <Stack gap="200">
      <Text msg={waiting(1)} role="timerM" numeric as="div" />
      <Text msg={waiting(12)} role="timerM" numeric as="div" />
      <Text msg={waiting(1000)} role="timerM" numeric as="div" />
    </Stack>
  {/snippet}
</Story>

<Story name="Clamped" args={{ maxLines: 2, msg: fixtureMessages.text.body }} />
