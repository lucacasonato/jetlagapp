<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import Stack from "../foundations/Stack.svelte";
  import { storyClockStart } from "../storydata-game.ts";
  import ClockStage from "../time/ClockStage.svelte";
  import UnlockChallenge from "./UnlockChallenge.svelte";
  import UnlockDemo from "./UnlockDemo.svelte";

  const { Story } = defineMeta({
    title: "Lobby/UnlockChallenge",
    component: UnlockChallenge,
    parameters: { status: "beta" },
  });

  const challenge = { component: "rulebook", page: 12, line: 7, word: 3, lineRule: "body_text_only" };
  const second = { component: "investigation_book", page: 31, line: 4, word: 9, lineRule: "all_text_lines" };
</script>

<!-- A pretend server: the word is "radar". Three wrong words lock it for fifteen minutes. -->
<Story name="Interactive">
  {#snippet template()}
    <UnlockDemo />
  {/snippet}
</Story>

<!-- The states the server can put it in. The visual baseline. -->
<Story name="States">
  {#snippet template()}
    <ClockStage start={storyClockStart()} scrub={false}>
      <Stack gap="800">
        <UnlockChallenge product="base" {challenge} attemptsLeft={3} onSubmit={() => {}} />
        <UnlockChallenge product="base" {challenge} attemptsLeft={2} state="wrong" onSubmit={() => {}} skipsRemaining={2} onNewQuestion={() => {}} />
        <UnlockChallenge product="exp1" challenge={second} attemptsLeft={2} state="verifying" onSubmit={() => {}} />
        <UnlockChallenge
          product="base"
          {challenge}
          attemptsLeft={0}
          state="lockedOut"
          blockedUntil={storyClockStart().add({ minutes: 15 })}
          onSubmit={() => {}}
        />
        <UnlockChallenge product="exp1" {challenge} attemptsLeft={3} state="success" onSubmit={() => {}} />
      </Stack>
    </ClockStage>
  {/snippet}
</Story>
