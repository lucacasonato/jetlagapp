<!--
  Story harness for UnlockChallenge: a pretend server. The right answer is
  "radar"; a wrong one costs a try, and three wrong ones lock the challenge for
  fifteen minutes on the fake clock. Fake data only.
-->
<script lang="ts">
  import { storyClockStart } from "../storydata-game.ts";
  import ClockStage from "../time/ClockStage.svelte";
  import UnlockChallenge from "./UnlockChallenge.svelte";

  interface Props {
    product?: "base" | "exp1";
  }

  const { product = "base" }: Props = $props();

  const ANSWER = "radar";
  const start = storyClockStart();

  let attempts = $state(3);
  let phase = $state<"idle" | "verifying" | "wrong" | "lockedOut" | "success">("idle");
  let blockedUntil = $state<Temporal.Instant | undefined>(undefined);
  let asked = $state(0);
  let page = $state(12);

  function submit(answer: string): void {
    if (answer.toLowerCase() === ANSWER) {
      phase = "success";
      return;
    }
    attempts -= 1;
    if (attempts <= 0) {
      phase = "lockedOut";
      blockedUntil = start.add({ minutes: 15 });
    } else {
      // One answer per question: a wrong word brings a new one.
      phase = "wrong";
      page += 1;
    }
  }
</script>

<ClockStage {start} scrub={false}>
  <UnlockChallenge
    {product}
    challenge={{ component: "rulebook", page, line: 7, word: 3, lineRule: "body_text_only" }}
    attemptsLeft={attempts}
    skipsRemaining={3 - asked}
    state={phase}
    {blockedUntil}
    onSubmit={submit}
    onLeave={() => {}}
    onNewQuestion={() => {
      asked += 1;
      page += 1;
      phase = "idle";
    }}
  />
</ClockStage>
