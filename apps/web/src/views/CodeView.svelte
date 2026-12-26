<!--
  A5 Verify email code (view): `EmailOtpVerification` in the page. The component
  needs the server's time for the resend cooldown, which the app's
  `ClockProvider` gives it. A failure that is not about the code (no
  connection) shows above it; a limit on sending shows with the resend button.
  The screen's title says "Check your email", so the component's own heading is
  for screen readers only.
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
    /** Why the last resend did not go out: a limit, said in the warning tone. */
    resendNotice?: TextContent | undefined;
    onSubmit: (code: string) => void;
    onResend: () => void;
    onChangeAddress: () => void;
    /** The code field, for the controller to focus. */
    codeInput?: HTMLInputElement | undefined;
  }

  let {
    email,
    resendAvailableAt,
    state,
    attemptsLeft,
    error,
    resendNotice,
    onSubmit,
    onResend,
    onChangeAddress,
    codeInput = $bindable(),
  }: Props = $props();
</script>

<OnboardingFrame name="sign-in-code" fill>
  {#if error !== undefined}
    <Banner tone="danger" title={error} />
  {/if}
  <EmailOtpVerification
    email={userText(email)}
    {resendAvailableAt}
    {state}
    {attemptsLeft}
    {resendNotice}
    {onSubmit}
    {onResend}
    {onChangeAddress}
    bind:codeInput
    fill
    titleHidden
  />
</OnboardingFrame>
