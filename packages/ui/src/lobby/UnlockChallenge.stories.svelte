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

<!-- On a phone the buttons stay at the foot of the screen. A block that starts before any question was issued has no prompt. -->
<Story name="Pinned">
  {#snippet template()}
    <ClockStage start={storyClockStart()} scrub={false}>
      <div class="phone">
        <UnlockChallenge product="base" {challenge} skipsRemaining={2} pinned onSubmit={() => {}} onNewQuestion={() => {}} />
      </div>
      <div class="phone">
        <UnlockChallenge
          product="base"
          state="lockedOut"
          pinned
          blockedUntil={storyClockStart().add({ minutes: 15 })}
          onSubmit={() => {}}
          onLeave={() => {}}
        />
      </div>
    </ClockStage>
  {/snippet}
</Story>

<style>
  .phone {
    --wp-unlock-gutter: var(--wp-space-400);
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    inline-size: 24rem;
    block-size: 36rem;
    margin-block-end: var(--wp-space-400);
    padding: var(--wp-space-400) var(--wp-space-400) 0;
    overflow: auto;
    border: 1px solid var(--wp-sys-border-subtle);
    background: var(--wp-sys-surface-base);
  }
</style>
