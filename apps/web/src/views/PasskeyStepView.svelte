<!--
  A6 Add a passkey (view): `PasskeyPrompt` in its `upgrade` mode, after an
  email sign-up. The person is already signed in: a passkey is an optional
  extra, and "Not now" carries on into the app with the email-code account.
-->
<script lang="ts">
  import { Heading, PasskeyPrompt, VisuallyHidden } from "@jetlag/ui";
  import OnboardingFrame from "./OnboardingFrame.svelte";

  interface Props {
    state: "idle" | "waiting" | "success" | "cancelled" | "unsupported" | "error";
    onAdd: () => void;
    onSkip: () => void;
  }

  const { state, onAdd, onSkip }: Props = $props();
</script>

<OnboardingFrame name="sign-in-passkey" fill>
  <!-- The screen has no top bar: the prompt's heading is the one on screen. -->
  <VisuallyHidden><Heading msg={{ key: "onboarding.passkeyStep.title" }} level={1} /></VisuallyHidden>
  <PasskeyPrompt mode="upgrade" {state} onContinue={onAdd} {onSkip} fill />
</OnboardingFrame>
