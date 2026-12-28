<!--
  The sign-in buttons for the current look, in the order that look uses:
  Google first on Android, Apple first elsewhere. Both are as wide as the list,
  so they line up. Each follows its provider's guidelines (see
  `SocialSignInButton`).
-->
<script lang="ts">
  import { useLook } from "../context/look.ts";
  import Stack from "../foundations/Stack.svelte";
  import SocialSignInButton from "./SocialSignInButton.svelte";
  import { type SocialProvider, socialProviderOrder, type SocialWording } from "./social.ts";

  interface Props {
    wording?: SocialWording;
    onPress: (provider: SocialProvider) => void;
  }

  const { wording = "continue", onPress }: Props = $props();

  const look = useLook();
  const order = $derived(socialProviderOrder(look.value));
</script>

<Stack gap="300" align="stretch">
  {#each order as provider (provider)}
    <SocialSignInButton {provider} {wording} onPress={() => onPress(provider)} />
  {/each}
</Stack>
