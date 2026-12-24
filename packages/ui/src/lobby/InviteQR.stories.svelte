<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import Stack from "../foundations/Stack.svelte";
  import { storyInvite } from "../storydata-game.ts";
  import InviteQR from "./InviteQR.svelte";

  const { Story } = defineMeta({
    title: "Lobby/InviteQR",
    component: InviteQR,
    parameters: { status: "beta" },
  });
</script>

<!-- A valid invite. The code is dark on light in every theme, and the link and the join code are written next to it. -->
<Story name="Valid">
  {#snippet template()}
    {@const invite = storyInvite()}
    <InviteQR url={invite.url} roomName={invite.roomName} code={invite.code} expiresAt={invite.expiresAt} />
  {/snippet}
</Story>

<!-- Expired and regenerating. -->
<Story name="ExpiredAndRegenerating">
  {#snippet template()}
    {@const invite = storyInvite()}
    <Stack gap="400">
      <InviteQR url={invite.url} roomName={invite.roomName} code={invite.code} state="expired" onRegenerate={() => {}} />
      <InviteQR url={invite.url} roomName={invite.roomName} code={invite.code} state="regenerating" onRegenerate={() => {}} />
    </Stack>
  {/snippet}
</Story>

<!-- The large size, for holding up to another phone. -->
<Story name="Large">
  {#snippet template()}
    {@const invite = storyInvite()}
    <InviteQR url={invite.url} roomName={invite.roomName} size="lg" />
  {/snippet}
</Story>
