<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { displayMessages } from "@jetlag/fixtures/messages";
  import Inline from "../foundations/Inline.svelte";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import ProgressBar from "./ProgressBar.svelte";
  import ProgressRing from "./ProgressRing.svelte";

  const { Story } = defineMeta({
    title: "Display/ProgressBar",
    component: ProgressBar,
    parameters: { status: "beta" },
    args: {
      value: 60,
      max: 100,
      tone: "accent",
      thickness: "regular",
      label: displayMessages.progress.uploading,
      valueText: displayMessages.progress.value,
    },
    argTypes: {
      value: { control: "number" },
      tone: { control: "radio", options: ["accent", "success", "warning", "danger"] },
      thickness: { control: "radio", options: ["thin", "regular", "thick"] },
    },
  });

  const TONES = ["accent", "success", "warning", "danger"] as const;
</script>

<Story name="Default" />

<!-- Bars and rings in every tone, thickness and the indeterminate state. -->
<Story name="Matrix">
  {#snippet template()}
    <Stack gap="400">
      {#each TONES as tone, index (tone)}
        <ProgressBar value={20 + index * 25} {tone} label={displayMessages.progress.uploading} />
      {/each}
      <ProgressBar value={50} thickness="thin" label={displayMessages.progress.uploading} />
      <ProgressBar value={50} thickness="thick" label={displayMessages.progress.uploading} />
      <ProgressBar label={displayMessages.progress.uploading} />
      <Inline gap="400" align="center">
        {#each TONES as tone, index (tone)}
          <ProgressRing value={20 + index * 25} {tone} label={displayMessages.progress.uploading} />
        {/each}
        <ProgressRing value={75} size="xl" thickness="thick" label={displayMessages.progress.uploading}>
          <Text msg={displayMessages.progress.value} role="caption" />
        </ProgressRing>
        <ProgressRing label={displayMessages.progress.uploading} />
      </Inline>
    </Stack>
  {/snippet}
</Story>

<!-- The ends of the range. Android's stop dot is gone at 100%. -->
<Story name="Ends">
  {#snippet template()}
    <Stack gap="400">
      {#each [0, 4, 96, 100] as value (value)}
        <ProgressBar {value} label={displayMessages.progress.uploading} />
      {/each}
      <Inline gap="400" align="center">
        {#each [0, 100] as value (value)}
          <ProgressRing {value} label={displayMessages.progress.uploading} />
        {/each}
        <ProgressRing value={100} tone="success" label={displayMessages.progress.uploading} />
      </Inline>
    </Stack>
  {/snippet}
</Story>
