<!--
  A6 Create passkey (view): `PasskeyPrompt` in the page. Shown once after an
  email sign-up; "Use email code instead" carries on without one.
-->
<script lang="ts">
  import { Heading, PasskeyPrompt, VisuallyHidden } from "@jetlag/ui";
  import OnboardingFrame from "./OnboardingFrame.svelte";

  interface Props {
    mode: "create" | "signIn" | "upgrade";
    state: "idle" | "waiting" | "success" | "cancelled" | "unsupported" | "error";
    onContinue: () => void;
    onUseEmail: () => void;
    onSkip?: (() => void) | undefined;
  }

  const { mode, state, onContinue, onUseEmail, onSkip }: Props = $props();
</script>

<OnboardingFrame name="sign-in-passkey">
  <!-- The screen has no top bar: the prompt's heading is the one on screen. -->
  <VisuallyHidden><Heading msg={{ key: "onboarding.passkeyStep.title" }} level={1} /></VisuallyHidden>
  <PasskeyPrompt {mode} {state} {onContinue} {onUseEmail} {onSkip} />
</OnboardingFrame>
