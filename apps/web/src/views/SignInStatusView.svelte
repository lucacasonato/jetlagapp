<!--
  The screens a person lands on from outside (view): the magic link in an email
  and the way back from a provider. They are working, asking whether to sign
  in on this device (a link opened on another device than the one that asked
  for the code, 05 §5.3), or failed with a way back.
-->
<script lang="ts">
  import { Button, EmptyState, ErrorState, Spinner, Stack, Text, type TextContent } from "@jetlag/ui";
  import OnboardingFrame from "./OnboardingFrame.svelte";

  interface Props {
    state: "working" | "confirm" | "failed";
    /** The reason for `failed`. */
    error?: TextContent | undefined;
    onConfirm?: (() => void) | undefined;
    onCancel?: (() => void) | undefined;
    onBack?: (() => void) | undefined;
  }

  const { state, error, onConfirm, onCancel, onBack }: Props = $props();
</script>

<OnboardingFrame name="sign-in-status">
  {#if state === "working"}
    <Stack gap="300" align="center">
      <Spinner size="lg" label={{ key: "onboarding.link.title" }} />
      <Text msg={{ key: "onboarding.link.title" }} role="headline" as="p" />
    </Stack>
  {:else if state === "confirm"}
    <Stack gap="400">
      <EmptyState
        icon="auth.key"
        title={{ key: "onboarding.link.confirm.title" }}
        body={{ key: "onboarding.link.confirm.body" }}
      />
      <Stack gap="200">
        <Button
          label={{ key: "onboarding.link.confirm.accept" }}
          variant="primary"
          size="lg"
          fullWidth
          onPress={() => onConfirm?.()}
        />
        <Button
          label={{ key: "common.action.cancel" }}
          variant="secondary"
          size="lg"
          fullWidth
          onPress={() => onCancel?.()}
        />
      </Stack>
    </Stack>
  {:else}
    <ErrorState
      title={{ key: "onboarding.link.failed" }}
      body={error}
      retryLabel={{ key: "onboarding.link.back" }}
      onRetry={onBack}
    />
  {/if}
</OnboardingFrame>
