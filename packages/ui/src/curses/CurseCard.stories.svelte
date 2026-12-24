<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { cardMessages, gameMessages } from "@jetlag/fixtures/messages";
  import Counted from "../harness/Counted.svelte";
  import Stack from "../foundations/Stack.svelte";
  import { storyCard, STORY_CARDS, storyCurse, storyNames, storyPictures } from "../storydata-cards.ts";
  import { storyClockStart } from "../storydata-game.ts";
  import ClockStage from "../time/ClockStage.svelte";
  import CurseCard from "./CurseCard.svelte";
  import type { CurseCondition, CurseState } from "./curses.ts";

  const { Story } = defineMeta({
    title: "Curses/CurseCard",
    component: CurseCard,
    parameters: { status: "beta" },
  });

  const STATES: readonly CurseState[] = [
    "casting",
    "castQueued",
    "active",
    "activeBlocking",
    "awaitingVerification",
    "cleared",
    "expired",
    "autoCleared",
    "penaltyAwarded",
    "cancelled",
  ];

  const at = () => storyClockStart();
  const luxury = () => storyCurse(STORY_CARDS.luxuryCar);
  const jammed = () => storyCurse(STORY_CARDS.jammedDoor);
  const tumble = () => storyCurse(STORY_CARDS.tumble);
  const timers = () => [
    {
      id: "lasts",
      kind: "curse" as const,
      label: gameMessages.label.curse,
      deadline: at().add({ minutes: 42 }),
    },
    {
      id: "retry",
      kind: "cooldown" as const,
      label: cardMessages.timer.retry,
      deadline: at().add({ minutes: 4 }),
    },
  ];
  const conditions = (): CurseCondition[] => [
    { id: "photo", label: cardMessages.requirement.photo, status: "unchecked", needsEvidence: true },
    {
      id: "water",
      label: cardMessages.requirement.water,
      status: "pass",
      computed: { mapVersion: "v12" },
    },
  ];
</script>

<!-- The seekers' card in every state: the tracker with its effect, cost, condition and timers. The visual baseline. -->
<Story name="Seeker states">
  {#snippet template()}
    <ClockStage start={at()} scrub={false}>
      <Stack gap="400">
        {#each STATES as state (state)}
          <CurseCard
            name={luxury().name}
            text={luxury().text}
            clarification={luxury().clarification}
            {state}
            viewer="seeker"
            blocks={["questions"]}
            castBy={storyNames().teamA}
            castAt={at()}
            cost={{
              discardedCount: 2,
              evidence: [{ id: "e1", kind: "photo", src: storyPictures().first, alt: cardMessages.evidenceAltCar }],
            }}
            conditions={conditions()}
            timers={timers()}
            counters={[{ id: "q", label: cardMessages.counterQuestions, done: 1, total: 3 }]}
          />
        {/each}
      </Stack>
    </ClockStage>
  {/snippet}
</Story>

<!-- The hider's version: the same card, marked "You cast this", with the cards that paid the cost. -->
<Story name="Hider">
  {#snippet template()}
    <ClockStage start={at()} scrub={false}>
      <CurseCard
        name={jammed().name}
        text={jammed().text}
        clarification={jammed().clarification}
        state="active"
        viewer="hider"
        castBy={storyNames().teamA}
        castAt={at()}
        cost={{ discardedCards: [storyCard(STORY_CARDS.veto), storyCard(STORY_CARDS.bonusSmall)] }}
        timers={timers()}
        penalty={{ label: cardMessages.penaltyEgg, award: Temporal.Duration.from({ minutes: 10 }), awarded: false }}
      />
    </ClockStage>
  {/snippet}
</Story>

<!-- A cost paid with a die, and the three layouts: full, feed and compact. -->
<Story name="Variants">
  {#snippet template()}
    <ClockStage start={at()} scrub={false}>
      <Stack gap="400">
        <CurseCard name={tumble().name} text={tumble().text} state="active" viewer="seeker" variant="full" cost={{ dice: { face: 3, source: "server" } }} timers={timers()} />
        <CurseCard name={tumble().name} text={tumble().text} state="activeBlocking" blocks={["questions", "transit"]} viewer="seeker" variant="feed" timers={timers()} />
        <CurseCard name={tumble().name} text={tumble().text} state="activeBlocking" blocks={["questions"]} viewer="seeker" variant="compact" timers={timers()} onPress={() => {}} />
        <CurseCard name={tumble().name} text={tumble().text} state="active" viewer="seeker" variant="compact" />
        <CurseCard name={tumble().name} text={tumble().text} state="cleared" viewer="seeker" variant="compact" />
      </Stack>
    </ClockStage>
  {/snippet}
</Story>

<!-- A paused timer shows the server's frozen value. -->
<Story name="Paused">
  {#snippet template()}
    <ClockStage start={at()} scrub={false}>
      <CurseCard
        name={jammed().name}
        text={jammed().text}
        state="active"
        viewer="seeker"
        timers={[{ id: "lasts", kind: "curse", label: gameMessages.label.curse, deadline: at().add({ minutes: 30 }), remainingAtPause: Temporal.Duration.from({ minutes: 30 }), pausedAt: at(), pausedReason: "game" }]}
      />
    </ClockStage>
  {/snippet}
</Story>

<!-- The actions the screen gives each side. Pressing one runs it; the count shows. -->
<Story name="Actions">
  {#snippet template()}
    <ClockStage start={at()} scrub={false}>
      <Counted>
        {#snippet children(press)}
          <CurseCard
            name={luxury().name}
            text={luxury().text}
            state="active"
            viewer="seeker"
            conditions={conditions()}
            actions={[
              { id: "clear", label: cardMessages.action.play, variant: "primary", onPress: press },
              { id: "report", label: cardMessages.action.details, variant: "text", onPress: () => {} },
            ]}
          />
        {/snippet}
      </Counted>
    </ClockStage>
  {/snippet}
</Story>
