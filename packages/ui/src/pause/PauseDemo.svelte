<!--
  Story harness for PauseOverlay: a pretend server. Request resume marks the
  pauser and the hider side. A nudge to the seekers brings them (the pretend
  seekers answer at once), and the countdown starts. The host can force the
  resume. The steps are shown for the tests.
-->
<script lang="ts">
  import { cardMessages, value } from "@jetlag/fixtures/messages";
  import Button from "../actions/Button.svelte";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import { storyNames, storyPause } from "../storydata-cards.ts";
  import PauseOverlay from "./PauseOverlay.svelte";
  import type { FrozenClock, ResumeRequirement } from "./pause.ts";

  interface Props {
    host?: boolean;
  }

  const { host = false }: Props = $props();

  const { reason, pausedAt, now } = storyPause();
  const names = storyNames();

  let open = $state(true);
  let requested = $state(false);
  let nudges = $state(0);
  let resumesAt = $state<Temporal.Instant | undefined>(undefined);
  let forced = $state(0);

  const clocks: FrozenClock[] = [
    { id: "hiding", kind: "generic", label: cardMessages.clock.hiding, remaining: Temporal.Duration.from({ minutes: 74 }) },
    { id: "question", kind: "photoAnswer", label: cardMessages.clock.question, remaining: Temporal.Duration.from({ minutes: 6, seconds: 12 }) },
  ];

  const requirements = $derived<ResumeRequirement[]>([
    { id: "pauser", label: names.first, done: requested },
    { id: "hider", label: names.teamA, done: requested },
    { id: "seekers", label: names.teamB, done: nudges > 0, onNudge: () => (nudges += 1) },
  ]);

  $effect(() => {
    if (requested && nudges > 0 && resumesAt === undefined) resumesAt = now.add({ seconds: 10 });
  });
</script>

<Stack gap="300" align="start">
  <Button label={cardMessages.action.open} onPress={() => (open = true)} />
  <span data-testid="pause"><Text msg={value(`${requested}|${nudges}|${forced}|${resumesAt !== undefined}`)} role="footnote" tone="secondary" numeric /></span>
</Stack>

<PauseOverlay
  bind:open
  {reason}
  pausedBy={names.first}
  {pausedAt}
  {clocks}
  {requirements}
  resumeRequested={requested}
  {resumesAt}
  {host}
  onRequestResume={() => (requested = true)}
  onWithdraw={() => (requested = false)}
  onForceResume={() => {
    forced += 1;
    resumesAt = now.add({ seconds: 10 });
  }}
  onOpenChat={() => (open = false)}
/>
