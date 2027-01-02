<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import Stack from "../foundations/Stack.svelte";
  import StackHost from "../nav/StackHost.svelte";
  import StackScreen from "../nav/StackScreen.svelte";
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

<!--
  On a phone the buttons are the screen's pinned foot: the screen's body scrolls
  above them and they are not part of it. The second phone is short, so the
  content has to scroll. A block that starts before any question was issued has
  no prompt.
-->
<Story name="Pinned">
  {#snippet template()}
    <ClockStage start={storyClockStart()} scrub={false}>
      <div class="phone" data-testid="phone-tall">
        <StackHost safeBottom>
          <StackScreen id="unlock-tall" title={{ key: "unlock.intro.title" }} animateEnter={false}>
            <div class="page">
              <UnlockChallenge product="base" {challenge} skipsRemaining={2} pinned onSubmit={() => {}} onNewQuestion={() => {}} />
            </div>
          </StackScreen>
        </StackHost>
      </div>
      <div class="phone" data-short data-testid="phone-short">
        <StackHost safeBottom>
          <StackScreen id="unlock-short" title={{ key: "unlock.intro.title" }} animateEnter={false}>
            <div class="page">
              <UnlockChallenge product="base" {challenge} skipsRemaining={2} pinned onSubmit={() => {}} onNewQuestion={() => {}} />
            </div>
          </StackScreen>
        </StackHost>
      </div>
      <div class="phone" data-testid="phone-locked">
        <StackHost safeBottom>
          <StackScreen id="unlock-locked" title={{ key: "unlock.intro.title" }} animateEnter={false}>
            <div class="page">
              <UnlockChallenge
                product="base"
                state="lockedOut"
                pinned
                blockedUntil={storyClockStart().add({ minutes: 15 })}
                onSubmit={() => {}}
                onLeave={() => {}}
              />
            </div>
          </StackScreen>
        </StackHost>
      </div>
    </ClockStage>
  {/snippet}
</Story>

<style>
  .phone {
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    inline-size: 24rem;
    block-size: 36rem;
    margin-block-end: var(--wp-space-400);
    border: 1px solid var(--wp-sys-border-subtle);
    background: var(--wp-sys-surface-base);
  }

  .phone[data-short] {
    block-size: 20rem;
  }

  .page {
    display: flex;
    flex-direction: column;
    min-block-size: 100%;
    box-sizing: border-box;
    padding: var(--wp-space-200) var(--wp-space-400) 0;
  }
</style>
