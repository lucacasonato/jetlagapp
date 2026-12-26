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

<!-- The three modes. The visual baseline. -->
<Story name="Modes">
  {#snippet template()}
    <Stack gap="800">
      <PasskeyPrompt mode="create" onContinue={none} onUseEmail={none} />
      <PasskeyPrompt mode="signIn" onContinue={none} onUseEmail={none} />
      <PasskeyPrompt mode="upgrade" onContinue={none} onSkip={none} />
    </Stack>
  {/snippet}
</Story>

<!-- Waiting for the system sheet, done, cancelled (neutral), unsupported and failed. -->
<Story name="States">
  {#snippet template()}
    <Stack gap="800">
      <PasskeyPrompt mode="create" state="waiting" onContinue={none} onUseEmail={none} />
      <PasskeyPrompt mode="create" state="success" onContinue={none} onUseEmail={none} />
      <PasskeyPrompt mode="signIn" state="cancelled" onContinue={none} onUseEmail={none} />
      <PasskeyPrompt mode="signIn" state="unsupported" onContinue={none} onUseEmail={none} />
      <PasskeyPrompt mode="signIn" state="error" onContinue={none} onUseEmail={none} />
      <PasskeyPrompt mode="upgrade" state="unsupported" onContinue={none} onSkip={none} />
      <PasskeyPrompt mode="upgrade" state="error" onContinue={none} onSkip={none} />
    </Stack>
  {/snippet}
</Story>
