<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import Stack from "../foundations/Stack.svelte";
  import { storyInvite } from "../storydata-game.ts";
  import ShareLink from "./ShareLink.svelte";
  import UnlockBadge from "./UnlockBadge.svelte";

  const { Story } = defineMeta({
    title: "Lobby/ShareLink and UnlockBadge",
    component: ShareLink,
    parameters: { status: "beta" },
  });
</script>

<!-- Copy shows "Link copied" for two seconds. Without a share handler there is no share button. -->
<Story name="ShareLink">
  {#snippet template()}
    {@const invite = storyInvite()}
    <Stack gap="400" align="start">
      <ShareLink url={invite.url} onCopy={() => {}} onShare={() => {}} />
      <ShareLink url={invite.url} onCopy={() => {}} showUrl={false} />
    </Stack>
  {/snippet}
</Story>

<!-- Which products a person has unlocked. -->
<Story name="UnlockBadge">
  {#snippet template()}
    <Stack gap="300" align="start">
      <UnlockBadge products={[]} />
      <UnlockBadge products={["base"]} />
      <UnlockBadge products={["base", "exp1"]} />
    </Stack>
  {/snippet}
</Story>
