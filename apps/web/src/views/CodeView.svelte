<!--
  A5 Verify email code (view): `EmailOtpVerification` in the page. The component
  needs the server's time for the resend cooldown, which the app's
  `ClockProvider` gives it. A failure that is not about the code (no
  connection, a limit on sending) shows above it.
-->
<script lang="ts">
  import { Banner, EmailOtpVerification, userText, type TextContent } from "@jetlag/ui";
  import OnboardingFrame from "./OnboardingFrame.svelte";

  interface Props {
    email: string;
    resendAvailableAt: Temporal.Instant;
    state: "awaiting" | "verifying" | "wrong" | "expired" | "rateLimited" | "verified";
    attemptsLeft?: number | undefined;
    /** Why a send or a check failed, when it is not one of the states. */
    error?: TextContent | undefined;
    onSubmit: (code: string) => void;
    onResend: () => void;
    onChangeAddress: () => void;
  }

  const {
    email,
    resendAvailableAt,
    state,
    attemptsLeft,
    error,
    onSubmit,
    onResend,
    onChangeAddress,
  }: Props = $props();
</script>

<OnboardingFrame name="sign-in-code">
  {#if error !== undefined}
    <Banner tone="danger" title={error} />
  {/if}
  <div class="otp">
    <EmailOtpVerification
      email={userText(email)}
      {resendAvailableAt}
      {state}
      {attemptsLeft}
      {onSubmit}
      {onResend}
      {onChangeAddress}
    />
  </div>
</OnboardingFrame>

<style>
  /* The ghost button's label starts one padding in; pull it back so the text
     lines up with the content edge. */
  .otp :global(.row:last-of-type) {
    margin-inline-start: calc(-1 * var(--wp-space-400));
  }
</style>
