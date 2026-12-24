<!--
  A team: its name (user text), a mark and the member count (04 §5.4). The mark
  has a different shape for each of the six slots, because there are no team
  colour tokens yet and colour must not carry the team alone. `role` adds the
  team's side: hiding is drawn with a dashed frame, seeking with a solid one,
  spectating plain, and the word is always written. The accessible name is one
  sentence: "Team Foxes, 3 players, hiding".
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import Text from "../foundations/Text.svelte";
  import type { UserText } from "../msg.ts";
  import type { TeamRole, TeamSlot } from "./game.ts";
  import TeamMark from "./TeamMark.svelte";

  interface Props {
    name: UserText;
    slot: TeamSlot;
    memberCount: number;
    role?: TeamRole | undefined;
    size?: "sm" | "md";
  }

  const { name, slot, memberCount, role, size = "md" }: Props = $props();

  const STATE_KEYS: Record<TeamRole, string> = {
    hiding: "game.team.state.hiding",
    seeking: "game.team.state.seeking",
    spectating: "game.team.state.spectating",
  };

  const messages = getMessagesContext();
  const nameText = $derived(messages.resolve(name));
  const label = $derived(
    role === undefined
      ? { key: "game.team.label", params: { name: nameText, count: memberCount } }
      : {
        key: "game.team.labelState",
        params: {
          name: nameText,
          count: memberCount,
          state: messages.resolve({ key: STATE_KEYS[role] }),
        },
      },
  );
</script>

<span class="team" role="group" aria-label={messages.resolve(label)} data-size={size} data-role={role}>
  <span class="mark" aria-hidden="true"><TeamMark {slot} /></span>
  <span class="text" aria-hidden="true">
    <Text msg={name} role={size === "sm" ? "label" : "bodyStrong"} tone="inherit" maxLines={1} />
    <span class="sub">
      <Text msg={{ key: "game.team.members", params: { count: memberCount } }} role="caption" tone="secondary" />
      {#if role !== undefined}
        <Text msg={{ key: STATE_KEYS[role] }} role="caption" tone="secondary" />
      {/if}
    </span>
  </span>
</span>

<style>
  .team {
    display: inline-flex;
    align-items: center;
    gap: var(--wp-space-200);
    box-sizing: border-box;
    max-inline-size: 100%;
    padding: var(--wp-space-100) var(--wp-space-300);
    border-radius: var(--wp-radius-md);
    border: var(--wp-border-frame-chip) solid var(--wp-sys-border-default);
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-text-primary);
  }

  .team[data-role="hiding"] {
    border-style: dashed;
    border-color: var(--wp-sys-role-hider-accent);
  }

  .team[data-role="seeking"] {
    border-color: var(--wp-sys-role-seeker-accent);
  }

  .team[data-size="sm"] {
    padding: var(--wp-space-050) var(--wp-space-200);
  }

  .mark {
    flex: none;
    display: inline-flex;
    color: var(--wp-accent);
  }

  .text {
    display: flex;
    flex-direction: column;
    min-inline-size: 0;
  }

  .sub {
    display: inline-flex;
    flex-wrap: wrap;
    gap: var(--wp-space-050) var(--wp-space-200);
  }

  .team[data-size="sm"] .sub {
    display: none;
  }
</style>
