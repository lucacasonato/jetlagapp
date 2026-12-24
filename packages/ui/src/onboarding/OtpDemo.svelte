<!--
  Story harness for EmailOtpVerification: a pretend server. The right code is
  123456; a wrong one costs a try. The resend cooldown runs on the fake clock.
-->
<script lang="ts">
  import { storyClockStart, storyEmail } from "../storydata-game.ts";
  import ClockStage from "../time/ClockStage.svelte";
  import EmailOtpVerification from "./EmailOtpVerification.svelte";

  const CODE = "123456";
  const start = storyClockStart();

  let phase = $state<"awaiting" | "verifying" | "wrong" | "expired" | "rateLimited" | "verified">("awaiting");
  let tries = $state(3);
</script>

<ClockStage {start} steps={[Temporal.Duration.from({ seconds: 30 })]}>
  <EmailOtpVerification
    email={storyEmail()}
    resendAvailableAt={start.add({ seconds: 45 })}
    state={phase}
    attemptsLeft={tries}
    onSubmit={(code) => {
      if (code === CODE) {
        phase = "verified";
        return;
      }
      tries -= 1;
      phase = tries <= 0 ? "rateLimited" : "wrong";
    }}
    onResend={() => {
      tries = 3;
      phase = "awaiting";
    }}
    onChangeAddress={() => {}}
  />
</ClockStage>
