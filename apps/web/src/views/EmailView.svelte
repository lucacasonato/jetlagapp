<!--
  A4 Email (view): the address the code goes to. The field also asks the browser
  to offer passkeys of this site (`webauthn` autofill), so a returning person
  can sign in without a code.
-->
<script lang="ts">
  import { Button, Stack, Text, TextField, type TextContent } from "@jetlag/ui";
  import OnboardingFrame from "./OnboardingFrame.svelte";

  interface Props {
    /** A first value, for example the address of a code that was not used. */
    email?: string;
    sending?: boolean;
    error?: TextContent | undefined;
    onSubmit: (email: string) => void;
    onInput?: (() => void) | undefined;
    /** The input, for the controller to focus. */
    element?: HTMLInputElement | undefined;
  }

  let {
    email = $bindable(""),
    sending = false,
    error,
    onSubmit,
    onInput,
    element = $bindable(),
  }: Props = $props();
</script>

<OnboardingFrame name="sign-in-email">
  <Text msg={{ key: "onboarding.email.intro" }} role="body" tone="secondary" as="p" />

  <Stack gap="300">
    <TextField
      label={{ key: "onboarding.email.label" }}
      bind:value={email}
      bind:element
      type="email"
      autocomplete="username webauthn"
      inputmode="email"
      enterkeyhint="send"
      {error}
      disabled={sending}
      {onInput}
      onSubmit={() => onSubmit(email)}
    />
    <Button
      label={{ key: "onboarding.email.send" }}
      variant="primary"
      size="lg"
      fullWidth
      loading={sending}
      onPress={() => onSubmit(email)}
    />
  </Stack>
</OnboardingFrame>
