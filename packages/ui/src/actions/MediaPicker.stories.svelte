<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { controlMessages } from "@jetlag/fixtures/controls-messages";
  import { waiting } from "@jetlag/fixtures/messages";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import Stateful from "../harness/Stateful.svelte";
  import MediaPicker from "./MediaPicker.svelte";

  const { Story } = defineMeta({
    title: "Primitives/MediaPicker",
    component: MediaPicker,
    parameters: { status: "beta" },
  });
</script>

<!-- Opens the system picker. The count shows how many files came back. -->
<Story name="Default">
  {#snippet template()}
    <Stateful initial={0}>
      {#snippet children(box)}
        <MediaPicker
          label={controlMessages.action.addPhoto}
          multiple
          onPick={(files) => (box.value = files.length)}
        />
        <Text msg={waiting(box.value)} role="footnote" tone="secondary" />
      {/snippet}
    </Stateful>
  {/snippet}
</Story>

<Story name="Matrix">
  {#snippet template()}
    <Stack gap="300" align="start">
      <MediaPicker label={controlMessages.action.addPhoto} onPick={() => {}} />
      <MediaPicker label={controlMessages.action.takePhoto} capture="environment" variant="primary" onPick={() => {}} />
      <MediaPicker label={controlMessages.action.addPhoto} accept={["image", "video"]} variant="tertiary" onPick={() => {}} />
      <MediaPicker label={controlMessages.action.addPhoto} disabled onPick={() => {}} />
    </Stack>
  {/snippet}
</Story>
