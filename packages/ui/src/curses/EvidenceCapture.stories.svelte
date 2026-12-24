<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { cardMessages } from "@jetlag/fixtures/messages";
  import Stack from "../foundations/Stack.svelte";
  import { storyPictures } from "../storydata-cards.ts";
  import EvidenceCapture from "./EvidenceCapture.svelte";
  import EvidenceDemo from "./EvidenceDemo.svelte";
  import type { EvidenceItem } from "./evidence.ts";

  const { Story } = defineMeta({
    title: "Curses/EvidenceCapture",
    component: EvidenceCapture,
    parameters: { status: "beta" },
  });

  const item = (id: string, upload: EvidenceItem["upload"], progress?: number): EvidenceItem => ({
    id,
    kind: "photo",
    src: storyPictures().first,
    alt: cardMessages.evidenceAlt,
    upload,
    progress,
  });
</script>

<!-- A pretend shell and server: pick a file, it uploads, the buttons below move it on. -->
<Story name="Interactive">
  {#snippet template()}
    <EvidenceDemo />
  {/snippet}
</Story>

<!-- Offline: the pick is kept and goes up when the connection is back. -->
<Story name="Offline">
  {#snippet template()}
    <EvidenceDemo offline />
  {/snippet}
</Story>

<!-- Every state of the evidence: empty, uploading, queued, submitted and failed. The visual baseline. -->
<Story name="States">
  {#snippet template()}
    <Stack gap="800">
      <EvidenceCapture items={[]} onPick={() => {}} />
      <EvidenceCapture items={[item("a", "capturing")]} onPick={() => {}} />
      <EvidenceCapture items={[item("a", "uploading", 0.65)]} onPick={() => {}} onRemove={() => {}} />
      <EvidenceCapture items={[item("a", "queued")]} offline onPick={() => {}} onRemove={() => {}} />
      <EvidenceCapture items={[item("a", "submitted")]} multiple={false} onPick={() => {}} />
      <EvidenceCapture items={[item("a", "failed")]} onPick={() => {}} onRetry={() => {}} onRemove={() => {}} onSubmit={() => {}} />
    </Stack>
  {/snippet}
</Story>
