<!--
  The sign-in buttons for the current look, in the order that look uses:
  Google first on Android, Apple first elsewhere. Each button shows its
  provider's official mark (see `SocialSignInButton`).
-->
<script lang="ts">
  import { useLook } from "../context/look.ts";
  import Stack from "../foundations/Stack.svelte";
  import SocialSignInButton from "./SocialSignInButton.svelte";
  import { type SocialProvider, socialProviderOrder } from "./social.ts";

  interface Props {
    onPress: (provider: SocialProvider) => void;
  }

  const { onPress }: Props = $props();

  const look = useLook();
  const order = $derived(socialProviderOrder(look.value));
</script>

<Stack gap="300" align="start">
  {#each order as provider (provider)}
    <SocialSignInButton {provider} onPress={() => onPress(provider)} />
  {/each}
</Stack>
