<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import Icon from "../foundations/Icon.svelte";
  import Inline from "../foundations/Inline.svelte";
  import Stack from "../foundations/Stack.svelte";
  import Counted from "../harness/Counted.svelte";
  import SocialSignInButton from "./SocialSignInButton.svelte";

  const { Story } = defineMeta({
    title: "Onboarding/SocialSignInButton",
    component: SocialSignInButton,
    parameters: { status: "beta" },
  });

  const none = () => {};
</script>

<!-- Each provider's styles, loading and error, text only. The visual baseline. -->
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

{#snippet standIn()}
  <Icon name="game.user" size="lg" />
{/snippet}

<!-- The `mark` slot, with a plain icon standing in for the provider's file. Press counts. The official files are not in the repository: onboarding.spec.md says which to add. -->
<Story name="WithMark">
  {#snippet template()}
    <Counted>
      {#snippet children(press)}
        <Stack gap="300" align="start">
          <SocialSignInButton provider="apple" variant="black" mark={standIn} onPress={press} />
          <SocialSignInButton provider="google" variant="light" mark={standIn} onPress={press} />
        </Stack>
      {/snippet}
    </Counted>
  {/snippet}
</Story>
