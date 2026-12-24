<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import Inline from "../foundations/Inline.svelte";
  import Stack from "../foundations/Stack.svelte";
  import SocialSignInButton from "./SocialSignInButton.svelte";

  const { Story } = defineMeta({
    title: "Onboarding/SocialSignInButton",
    component: SocialSignInButton,
    parameters: { status: "beta" },
  });

  const none = () => {};
</script>

<!-- Each provider's styles, loading and error. The provider logos are not drawn yet. The visual baseline. -->
<Story name="Matrix">
  {#snippet template()}
    <Stack gap="300" align="start">
      <Inline gap="300" wrap>
        <SocialSignInButton provider="apple" variant="black" onPress={none} />
        <SocialSignInButton provider="apple" variant="white" onPress={none} />
        <SocialSignInButton provider="apple" variant="outline" onPress={none} />
      </Inline>
      <Inline gap="300" wrap>
        <SocialSignInButton provider="google" variant="light" onPress={none} />
        <SocialSignInButton provider="google" variant="dark" onPress={none} />
        <SocialSignInButton provider="google" variant="neutral" onPress={none} />
      </Inline>
      <Inline gap="300" wrap>
        <SocialSignInButton provider="apple" loading onPress={none} />
        <SocialSignInButton provider="google" error onPress={none} />
      </Inline>
    </Stack>
  {/snippet}
</Story>
