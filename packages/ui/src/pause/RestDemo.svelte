<!--
  Story harness for RestPeriodScreen: a pretend server. "I'm in position"
  marks the viewer's team; the host start asks first. The steps are shown for
  the tests.
-->
<script lang="ts">
  import { cardMessages, value } from "@jetlag/fixtures/messages";
  import Button from "../actions/Button.svelte";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import { storyNames, storyRest } from "../storydata-cards.ts";
  import type { DayStartLine, FrozenClock, PositionCheck } from "./pause.ts";
  import RestPeriodScreen from "./RestPeriodScreen.svelte";

  interface Props {
    host?: boolean;
    position?: PositionCheck;
    /** No day is scheduled after this one. */
    noNext?: boolean;
  }

  const { host = false, position: check = { state: "unknown" }, noNext = false }: Props = $props();

  const rest = storyRest();
  const names = storyNames();

  let open = $state(true);
  let inPosition = $state(false);
  let started = $state(0);
  let nudges = $state(0);

  const clocks: FrozenClock[] = [
    { id: "hiding", kind: "generic", label: cardMessages.clock.hiding, remaining: Temporal.Duration.from({ hours: 2, minutes: 41, seconds: 5 }) },
    { id: "question", kind: "photoAnswer", label: cardMessages.clock.question, remaining: Temporal.Duration.from({ minutes: 6, seconds: 12 }) },
  ];

  const lines = $derived<DayStartLine[]>([
    { id: "a", team: names.teamA, confirmedBy: inPosition ? names.first : undefined, mine: true },
    { id: "b", team: names.teamB, onNudge: () => (nudges += 1) },
  ]);
</script>

<Stack gap="300" align="start">
  <Button label={cardMessages.action.open} onPress={() => (open = true)} />
  <span data-testid="rest"><Text msg={value(`${inPosition}|${started}|${nudges}`)} role="footnote" tone="secondary" numeric /></span>
</Stack>

<RestPeriodScreen
  bind:open
  day={rest.day}
  startedAt={rest.startedAt}
  nextStart={noNext ? undefined : rest.nextStart}
  viewerTimeZone="Europe/London"
  {clocks}
  positionLabel={cardMessages.positionLabel}
  checkOpen
  {lines}
  positionCheck={check}
  {inPosition}
  {host}
  skipped={[cardMessages.skip.team, cardMessages.skip.early]}
  onInPosition={() => (inPosition = true)}
  onStartDay={() => (started += 1)}
  onOpenChat={() => (open = false)}
  position={thumbnail}
/>

{#snippet thumbnail()}
  <Text msg={cardMessages.map} role="callout" tone="secondary" />
{/snippet}
