<!--
  A11 Own the game? (view): two choices. Yes leads to the challenge, no to the
  explanation of what stays locked. The question is the screen's title.
-->
<script lang="ts">
  import { Button, Text } from "@jetlag/ui";
  import OnboardingFrame from "../OnboardingFrame.svelte";

  interface Props {
    onYes: () => void;
    onNo: () => void;
  }

  const { onYes, onNo }: Props = $props();
</script>

<OnboardingFrame name="unlock-own">
  <Text msg={{ key: "unlock.own.body" }} role="body" tone="secondary" as="p" />

  {#snippet actions()}
    <Button label={{ key: "unlock.own.yes" }} variant="primary" size="lg" fullWidth onPress={onYes} />
    <Button label={{ key: "unlock.own.no" }} variant="tertiary" size="lg" fullWidth onPress={onNo} />
  {/snippet}
</OnboardingFrame>
