<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import Stack from "../foundations/Stack.svelte";
  import Counted from "../harness/Counted.svelte";
  import Scheme from "../harness/Scheme.svelte";
  import SocialSignInButton from "./SocialSignInButton.svelte";
  import SocialSignInList from "./SocialSignInList.svelte";
  import type { AppleVariant, GoogleVariant, SocialWording } from "./social.ts";

  const { Story } = defineMeta({
    title: "Onboarding/SocialSignInButton",
    component: SocialSignInButton,
    parameters: { status: "beta" },
  });

  const none = () => {};

  // The styles each guideline allows on a light and on a dark background.
  // Apple's black style is never used on a dark one, its white style is for
  // dark ones, and the outline is for light ones.
  const APPLE: Record<"light" | "dark", readonly AppleVariant[]> = {
    light: ["black", "outline"],
    dark: ["white"],
  };
  const GOOGLE: readonly GoogleVariant[] = ["light", "dark", "neutral"];
  const WORDINGS: readonly SocialWording[] = ["signIn", "continue"];
</script>

<!--
  Apple's styles allowed on the page's background, with both titles: black and
  outline on light themes, white on dark.
-->
<Story name="Apple">
  {#snippet template()}
    <Scheme>
      {#snippet children(dark)}
        <Stack gap="300" align="stretch">
          {#each APPLE[dark ? "dark" : "light"] as variant (variant)}
            {#each WORDINGS as wording (wording)}
              <SocialSignInButton provider="apple" {variant} {wording} onPress={none} />
            {/each}
          {/each}
        </Stack>
      {/snippet}
    </Scheme>
  {/snippet}
</Story>

<!-- Google's three themes, with both titles. Each may sit on a light or a dark page. -->
<Story name="Google">
  {#snippet template()}
    <Scheme>
      {#snippet children()}
        <Stack gap="300" align="stretch">
          {#each GOOGLE as variant (variant)}
            {#each WORDINGS as wording (wording)}
              <SocialSignInButton provider="google" {variant} {wording} onPress={none} />
            {/each}
          {/each}
        </Stack>
      {/snippet}
    </Scheme>
  {/snippet}
</Story>

<!--
  The default pair for the page, in the look's order: one height, one width,
  one shape and one fill, so neither provider stands out. Press counts.
-->
<Story name="Pair">
  {#snippet template()}
    <Counted>
      {#snippet children(press)}
        <Scheme>
          {#snippet children()}
            <SocialSignInList onPress={press} />
          {/snippet}
        </Scheme>
      {/snippet}
    </Counted>
  {/snippet}
</Story>

<!-- Loading (busy, presses ignored) and the failure line, for both providers. -->
<Story name="States">
  {#snippet template()}
    <Scheme>
      {#snippet children()}
        <Stack gap="300" align="stretch">
          <SocialSignInButton provider="apple" loading onPress={none} />
          <SocialSignInButton provider="google" loading onPress={none} />
          <SocialSignInButton provider="apple" error onPress={none} />
          <SocialSignInButton provider="google" error onPress={none} />
        </Stack>
      {/snippet}
    </Scheme>
  {/snippet}
</Story>

<!-- The list for each look: Google first on Android, Apple first elsewhere. -->
<Story name="Order">
  {#snippet template()}
    <SocialSignInList onPress={none} />
  {/snippet}
</Story>
