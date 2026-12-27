<!--
  The Profile tab (controller): the list of settings on a phone. From a wide
  window the list is beside the page (the Profile layout), and the tab opens
  on Account.
-->
<script lang="ts">
  import AccountScreen from "./AccountScreen.svelte";
  import ProfileMenu from "./ProfileMenu.svelte";
  import { getProfileLayout } from "./profile-layout.ts";
  import Screen from "./Screen.svelte";

  const layout = getProfileLayout();
</script>

{#if layout.wide}
  <AccountScreen />
{:else}
  <Screen id="profile">
    <ProfileMenu />
  </Screen>
{/if}
