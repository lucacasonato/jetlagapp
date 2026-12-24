<!--
  Story harness for EvidenceCapture: a pretend shell and server. A picked file
  becomes an item that is uploading; "Server accepts" and "Connection fails"
  stand in for the network. Retry uploads again. The items' states are shown
  for the tests.
-->
<script lang="ts">
  import { cardMessages, value } from "@jetlag/fixtures/messages";
  import Button from "../actions/Button.svelte";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import { storyPictures } from "../storydata-cards.ts";
  import type { CurseCondition } from "./curses.ts";
  import EvidenceCapture from "./EvidenceCapture.svelte";
  import type { EvidenceItem, EvidenceSource } from "./evidence.ts";

  interface Props {
    offline?: boolean;
    sources?: readonly EvidenceSource[];
    multiple?: boolean;
  }

  const { offline = false, sources = ["camera", "video", "library"], multiple = true }: Props = $props();

  let items = $state<EvidenceItem[]>([]);
  let submitted = $state(0);
  let counter = 0;
  const picture = storyPictures().first;

  const requirements: CurseCondition[] = [
    { id: "photo", label: cardMessages.requirement.photo, status: "unchecked", needsEvidence: true },
    { id: "water", label: cardMessages.requirement.water, status: "pass", computed: { mapVersion: "v12" } },
  ];

  function pick(files: File[], source: EvidenceSource): void {
    for (const _ of files) {
      counter += 1;
      items = [...items, {
        id: `item-${counter}`,
        kind: source === "video" ? "video" : "photo",
        src: source === "video" ? undefined : picture,
        alt: cardMessages.evidenceAlt,
        upload: offline ? "queued" : "uploading",
        progress: 0.4,
      }];
    }
  }

  const update = (upload: EvidenceItem["upload"]) =>
    (items = items.map((item) => ({ ...item, upload })));
</script>

<Stack gap="400">
  <EvidenceCapture
    {requirements}
    {items}
    {sources}
    {multiple}
    {offline}
    onPick={pick}
    onRemove={(id) => (items = items.filter((item) => item.id !== id))}
    onRetry={(id) => (items = items.map((item) => item.id === id ? { ...item, upload: "uploading" } : item))}
    onSubmit={() => (submitted += 1)}
  />
  <Stack gap="200" align="start">
    <Button label={cardMessages.action.accept} variant="tertiary" onPress={() => update("submitted")} />
    <Button label={cardMessages.action.fail} variant="tertiary" onPress={() => update("failed")} />
  </Stack>
  <span data-testid="evidence"><Text msg={value(`${items.map((item) => item.upload).join(",")}|${submitted}`)} role="footnote" tone="secondary" numeric /></span>
</Stack>
