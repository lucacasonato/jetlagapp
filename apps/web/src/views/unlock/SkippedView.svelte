<!--
  A13b What stays locked (view): what a person can and cannot do without the
  unlock, and the way back to it.
-->
<script lang="ts">
  import { Button, Text } from "@jetlag/ui";
  import OnboardingFrame from "../OnboardingFrame.svelte";
  import BenefitList from "./BenefitList.svelte";

  interface Props {
    onDone: () => void;
    onUnlock: () => void;
  }

  const { onDone, onUnlock }: Props = $props();
</script>

<OnboardingFrame name="unlock-skipped">
  <BenefitList
    title={{ key: "unlock.skipped.can.title" }}
    level={2}
    items={[
      { key: "unlock.skipped.can.join" },
      { key: "unlock.skipped.can.play" },
      { key: "unlock.skipped.can.chat" },
      { key: "unlock.skipped.can.read" },
    ]}
  />
  <BenefitList
    title={{ key: "unlock.skipped.cannot.title" }}
    level={2}
    mark="lock"
    items={[
      { key: "unlock.skipped.cannot.maps" },
      { key: "unlock.skipped.cannot.rooms" },
      { key: "unlock.skipped.cannot.start" },
      { key: "unlock.skipped.cannot.read" },
      { key: "unlock.skipped.cannot.expansion" },
    ]}
  />
  <Text msg={{ key: "unlock.skipped.later" }} role="callout" tone="secondary" as="p" />

  {#snippet actions()}
    <Button label={{ key: "unlock.skipped.done" }} variant="primary" size="lg" fullWidth onPress={onDone} />
    <Button label={{ key: "unlock.skipped.unlock" }} variant="tertiary" size="lg" fullWidth onPress={onUnlock} />
  {/snippet}
</OnboardingFrame>
