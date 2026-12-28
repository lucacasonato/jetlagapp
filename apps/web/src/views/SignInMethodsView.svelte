<!--
  A3 Sign-in method (view): the provider buttons in the order the platform uses
  (Apple first on iOS and the web, Google first on Android), the passkey, and
  the email route below a divider. A new account and a returning one take the
  same screen. The buttons come from `@jetlag/ui`; this view only lists the
  ones this device can offer. They are the screen's actions: on a phone they
  sit at the bottom, within reach.
-->
<script lang="ts">
  import {
    Banner,
    Button,
    Divider,
    SocialSignInButton,
    Stack,
    Text,
    type TextContent,
  } from "@jetlag/ui";
  import OnboardingFrame from "./OnboardingFrame.svelte";

  type Provider = "apple" | "google";

  interface Props {
    /** In the order to show them. */
    providers: readonly Provider[];
    /** Whether this device can use a passkey. */
    passkey: boolean;
    /** What is waiting for the system or the provider. */
    busy?: Provider | "passkey" | undefined;
    /** Why the last try failed. */
    error?: TextContent | undefined;
    /** The provider whose button shows its own failure line. */
    failed?: Provider | undefined;
    onProvider: (provider: Provider) => void;
    onPasskey: () => void;
    onEmail: () => void;
  }

  const {
    providers,
    passkey,
    busy,
    error,
    failed,
    onProvider,
    onPasskey,
    onEmail,
  }: Props = $props();
</script>

<OnboardingFrame name="sign-in">
  <Text msg={{ key: "onboarding.signIn.intro" }} role="body" tone="secondary" as="p" />

  {#if error !== undefined}
    <Banner tone="danger" title={error} />
  {/if}

  {#snippet actions()}
    <div class="methods">
      <Stack gap="300" align="stretch">
        {#each providers as provider (provider)}
          <SocialSignInButton
            {provider}
            wording="continue"
            loading={busy === provider}
            error={failed === provider}
            onPress={() => onProvider(provider)}
          />
        {/each}
        {#if passkey}
          <Button
            label={{ key: "onboarding.passkey.continue" }}
            icon="auth.key"
            variant="secondary"
            size="lg"
            fullWidth
            loading={busy === "passkey"}
            onPress={onPasskey}
          />
        {/if}
      </Stack>

      <div class="or">
        <Divider />
        <Text msg={{ key: "onboarding.signIn.or" }} role="caption" tone="secondary" />
        <Divider />
      </div>

      <Button
        label={{ key: "onboarding.signIn.email" }}
        icon="auth.mail"
        variant="secondary"
        size="lg"
        fullWidth
        onPress={onEmail}
      />
    </div>
  {/snippet}
</OnboardingFrame>

<style>
  .methods {
    display: flex;
    flex: 1 1 100%;
    flex-direction: column;
    gap: var(--wp-space-400);
  }

  .or {
    display: flex;
    align-items: center;
    gap: var(--wp-space-300);
  }

  .or > :global(.divider) {
    flex: 1;
  }
</style>
