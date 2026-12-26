<!--
  A2 Welcome (view): the app, one line of pitch, and the two ways in. An invite
  link brings people here too, and then says so.
-->
<script lang="ts">
  import { Button, Icon, Stack, Text } from "@jetlag/ui";
  import OnboardingFrame from "./OnboardingFrame.svelte";

  interface Props {
    /** The person came from an invite link. */
    invited: boolean;
    onGetStarted: () => void;
    onHaveAccount: () => void;
  }

  const { invited, onGetStarted, onHaveAccount }: Props = $props();
</script>

<OnboardingFrame name="welcome">
  <Stack gap="400">
    <span class="emblem"><Icon name="nav.map" size="xl" container="hexagon" /></span>
    <Text msg={{ key: "common.app.name" }} role="display" as="h1" />
    <Text
      msg={{ key: invited ? "onboarding.welcome.invited" : "onboarding.welcome.pitch" }}
      role="headline"
      as="p"
    />
    <Text msg={{ key: "onboarding.welcome.ownership" }} role="callout" tone="secondary" as="p" />
  </Stack>
  <Stack gap="200">
    <Button
      label={{ key: "onboarding.welcome.getStarted" }}
      variant="primary"
      size="lg"
      fullWidth
      onPress={onGetStarted}
    />
    <Button
      label={{ key: "onboarding.welcome.haveAccount" }}
      variant="secondary"
      size="lg"
      fullWidth
      onPress={onHaveAccount}
    />
  </Stack>
</OnboardingFrame>

<style>
  .emblem {
    display: inline-flex;
    color: var(--wp-accent);
  }
</style>
