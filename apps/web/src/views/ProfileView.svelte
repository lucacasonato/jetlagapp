<!--
  A10 Profile setup (view): the name other players see, and the way out to
  another account for someone who signed in with the wrong one.
  The photo is not here yet.
  TODO(SCR-03): the optional photo (`MediaPicker`) needs the media upload
  client, which does not exist yet.
-->
<script lang="ts">
  import { Button, Text, TextField, type TextContent } from "@jetlag/ui";
  import OnboardingFrame from "./OnboardingFrame.svelte";

  interface Props {
    name?: string;
    saving?: boolean;
    error?: TextContent | undefined;
    maxLength: number;
    onSubmit: (name: string) => void;
    /** Signs out, to start again with another account. */
    onOtherAccount: () => void;
    onInput?: (() => void) | undefined;
    /** The input, for the controller to focus. */
    element?: HTMLInputElement | undefined;
  }

  let {
    name = $bindable(""),
    saving = false,
    error,
    maxLength,
    onSubmit,
    onOtherAccount,
    onInput,
    element = $bindable(),
  }: Props = $props();

</script>

<OnboardingFrame name="sign-in-profile">
  <Text msg={{ key: "onboarding.profile.intro" }} role="body" tone="secondary" as="p" />

  <TextField
    label={{ key: "onboarding.profile.label" }}
    bind:value={name}
    bind:element
    autocomplete="nickname"
    enterkeyhint="done"
    maxlength={maxLength}
    {error}
    disabled={saving}
    {onInput}
    onSubmit={() => onSubmit(name)}
  />

  {#snippet actions()}
    <Button
      label={{ key: "onboarding.profile.continue" }}
      variant="primary"
      size="lg"
      fullWidth
      loading={saving}
      onPress={() => onSubmit(name)}
    />
    <Button
      label={{ key: "onboarding.profile.otherAccount" }}
      variant="tertiary"
      size="lg"
      fullWidth
      disabled={saving}
      onPress={onOtherAccount}
    />
  {/snippet}
</OnboardingFrame>
