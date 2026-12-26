<script lang="ts">
  import { page } from "$app/state";
  import JoinInviteScreen from "#lib/JoinInviteScreen.svelte";
</script>

{#key page.params["inviteToken"]}
  <JoinInviteScreen token={page.params["inviteToken"] ?? ""} />
{/key}
