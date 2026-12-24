<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import Stack from "../foundations/Stack.svelte";
  import PasskeyPrompt from "./PasskeyPrompt.svelte";

  const { Story } = defineMeta({
    title: "Onboarding/PasskeyPrompt",
    component: PasskeyPrompt,
    parameters: { status: "beta" },
  });

  const none = () => {};
</script>

<!-- The three modes, per platform. The visual baseline. -->
<Story name="Modes">
  {#snippet template()}
    <Stack gap="800">
      <PasskeyPrompt mode="create" platform="ios" onContinue={none} onUseEmail={none} />
      <PasskeyPrompt mode="signIn" platform="android" onContinue={none} onUseEmail={none} />
      <PasskeyPrompt mode="upgrade" platform="web" onContinue={none} onUseEmail={none} onSkip={none} />
    </Stack>
  {/snippet}
</Story>

<!-- Waiting for the system sheet, done, cancelled (neutral), unsupported and failed. -->
<Story name="States">
  {#snippet template()}
    <Stack gap="800">
      <PasskeyPrompt mode="create" platform="ios" state="waiting" onContinue={none} onUseEmail={none} />
      <PasskeyPrompt mode="create" platform="ios" state="success" onContinue={none} onUseEmail={none} />
      <PasskeyPrompt mode="signIn" platform="android" state="cancelled" onContinue={none} onUseEmail={none} />
      <PasskeyPrompt mode="signIn" platform="web" state="unsupported" onContinue={none} onUseEmail={none} />
      <PasskeyPrompt mode="signIn" platform="web" state="error" onContinue={none} onUseEmail={none} />
    </Stack>
  {/snippet}
</Story>
