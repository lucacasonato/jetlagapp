<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import Stack from "../foundations/Stack.svelte";
  import { storyClockStart, storyEmail } from "../storydata-game.ts";
  import ClockStage from "../time/ClockStage.svelte";
  import EmailOtpVerification from "./EmailOtpVerification.svelte";
  import OtpDemo from "./OtpDemo.svelte";

  const { Story } = defineMeta({
    title: "Onboarding/EmailOtpVerification",
    component: EmailOtpVerification,
    parameters: { status: "beta" },
  });

  const none = () => {};
</script>

<!-- A pretend server: the code is 123456. Move the clock 30 s twice and the resend button wakes up. -->
<Story name="Interactive">
  {#snippet template()}
    <OtpDemo />
  {/snippet}
</Story>

<!-- The states the server can put it in. The visual baseline. -->
<Story name="States">
  {#snippet template()}
    {@const start = storyClockStart()}
    <ClockStage {start} scrub={false}>
      <Stack gap="800">
        <EmailOtpVerification email={storyEmail()} resendAvailableAt={start.add({ seconds: 45 })} onSubmit={none} onResend={none} onChangeAddress={none} onOpenMail={none} />
        <EmailOtpVerification email={storyEmail()} resendAvailableAt={start.subtract({ seconds: 1 })} state="verifying" onSubmit={none} onResend={none} onChangeAddress={none} />
        <EmailOtpVerification email={storyEmail()} resendAvailableAt={start.subtract({ seconds: 1 })} state="wrong" attemptsLeft={2} onSubmit={none} onResend={none} onChangeAddress={none} />
        <EmailOtpVerification email={storyEmail()} resendAvailableAt={start.subtract({ seconds: 1 })} state="expired" onSubmit={none} onResend={none} onChangeAddress={none} />
        <EmailOtpVerification email={storyEmail()} resendAvailableAt={start.add({ seconds: 600 })} state="rateLimited" onSubmit={none} onResend={none} onChangeAddress={none} />
        <EmailOtpVerification
          email={storyEmail()}
          resendAvailableAt={start.add({ seconds: 300 })}
          resendNotice={{ key: "onboarding.otp.resendLimited" }}
          onSubmit={none}
          onResend={none}
          onChangeAddress={none}
        />
        <EmailOtpVerification email={storyEmail()} resendAvailableAt={start} state="verified" onSubmit={none} onResend={none} onChangeAddress={none} />
      </Stack>
    </ClockStage>
  {/snippet}
</Story>
