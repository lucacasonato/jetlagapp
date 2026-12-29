<!--
  Story harness for CurseReview: the hider's verdict on a claim. Confirm and
  Dispute are logged for the tests.
-->
<script lang="ts">
  import { cardMessages, value } from "@jetlag/fixtures/messages";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import { storyNames, storyPictures } from "../storydata-cards.ts";
  import { storyClockStart } from "../storydata-game.ts";
  import ClockStage from "../time/ClockStage.svelte";
  import type { EvidenceView } from "./curses.ts";
  import CurseReview from "./CurseReview.svelte";

  interface Props {
    /** Photos in the claim: 0 to 2, and a note after them. */
    photos?: number;
    note?: boolean;
    timer?: boolean;
    sending?: boolean;
  }

  const { photos = 2, note = false, timer = false, sending = false }: Props = $props();

  const at = storyClockStart();
  const evidence = $derived<EvidenceView[]>([
    ...[storyPictures().first, storyPictures().second].slice(0, photos).map((src, index) => ({
      id: `p-${index}`,
      kind: "photo" as const,
      src,
      alt: cardMessages.evidenceAltCar,
    })),
    ...(note ? [{ id: "n", kind: "text" as const, alt: cardMessages.evidenceAlt, caption: cardMessages.requirement.photo }] : []),
  ]);

  let log = $state<string[]>([]);
</script>

<ClockStage start={at} scrub={false}>
  <Stack gap="400">
    <CurseReview
      by={storyNames().teamA}
      {at}
      {evidence}
      autoConfirm={timer
      ? { id: "claim", kind: "generic", label: cardMessages.timer.confirm, deadline: at.add({ minutes: 20 }), startedAt: at }
      : undefined}
      status={{ pending: sending ? ["ConfirmCurseClear"] : [], refused: undefined }}
      onConfirm={() => (log = [...log, "confirm"])}
      onDispute={() => (log = [...log, "dispute"])}
    />
    <span data-testid="review"><Text msg={value(log.length === 0 ? "none" : log.join(","))} role="footnote" tone="secondary" numeric /></span>
  </Stack>
</ClockStage>
