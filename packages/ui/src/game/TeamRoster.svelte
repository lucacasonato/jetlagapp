<!--
  Every team of a game with its members (04 §5.4; the Game tab's Players,
  03 §2.7 G19, G34): each team's mark, its side this run and member count,
  then a row per member with the avatar and name, whether it is you, the
  host, the hider team's location anchor, and how fresh their location is
  where the viewer may see it (the screen leaves `location` out where not).
  A member of a hider team of several can make themself the anchor
  (`canTakeAnchor`). Every status has words, not colour alone.
-->
<script lang="ts">
  import Button from "../actions/Button.svelte";
  import List from "../containers/List.svelte";
  import ListItem from "../containers/ListItem.svelte";
  import Stack from "../foundations/Stack.svelte";
  import Avatar from "../display/Avatar.svelte";
  import Heading from "../foundations/Heading.svelte";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import { userText } from "../msg.ts";
  import type { RosterPlayer, RosterView } from "./game.ts";
  import TeamBadge from "./TeamBadge.svelte";

  interface Props {
    players: RosterView;
    /** The anchor change is on its way. */
    takingAnchor?: boolean;
    onTakeAnchor?: (() => void) | undefined;
  }

  const { players, takingAnchor = false, onTakeAnchor }: Props = $props();

  const ring = (role: string | undefined) =>
    role === "hiding" ? "hider" : role === "seeking" ? "seeker" : "none";
</script>

{#snippet status(player: RosterPlayer)}
  <span class="status">
    {#if player.you}
      <span class="item"><Text msg={{ key: "game.player.you" }} role="caption" tone="secondary" /></span>
    {/if}
    {#if player.host}
      <span class="item"><Icon name="ui.check" size="sm" /><Text msg={{ key: "game.player.host" }} role="caption" tone="secondary" /></span>
    {/if}
    {#if player.anchor}
      <span class="item" data-testid="anchor"><Icon name="ui.locationPin" size="sm" /><Text msg={{ key: "game.players.anchor" }} role="caption" tone="secondary" /></span>
    {/if}
    {#if player.location.kind === "seen"}
      <span class="item" data-location="seen">
        <Text
          msg={{ key: "game.players.seen", params: { age: player.location.age } }}
          role="caption"
          tone="secondary"
        />
      </span>
    {:else if player.location.kind === "none"}
      <span class="item" data-location="none">
        <Text msg={{ key: "game.players.noLocation" }} role="caption" tone="secondary" />
      </span>
    {/if}
  </span>
{/snippet}

<section data-testid="players" aria-labelledby="players-title">
  <Stack gap="300">
    <span id="players-title"><Heading msg={{ key: "game.players.title" }} level={2} /></span>
    {#each players.teams as team (team.id)}
      <div class="team" data-team={team.id} data-role={team.role}>
        <Stack gap="200">
          <TeamBadge
            name={userText(team.name)}
            {...{ slot: team.slot }}
            memberCount={team.members.length}
            role={team.role}
          />
          {#if team.members.length > 0}
            <List label={userText(team.name)}>
              {#each team.members as player (player.id)}
                <ListItem title={userText(player.name)}>
                  {#snippet leading()}
                    <Avatar name={userText(player.name)} src={player.src} size="sm" ring={ring(team.role)} decorative />
                  {/snippet}
                  {#snippet detail()}
                    {@render status(player)}
                  {/snippet}
                </ListItem>
              {/each}
            </List>
          {/if}
          {#if team.role === "hiding" && players.canTakeAnchor}
            <div data-testid="take-anchor">
              <Button
                variant="secondary"
                label={{ key: "game.players.takeAnchor" }}
                loading={takingAnchor}
                onPress={() => onTakeAnchor?.()}
              />
              <Text msg={{ key: "game.players.takeAnchorHint" }} role="caption" tone="secondary" />
            </div>
          {/if}
        </Stack>
      </div>
    {/each}
  </Stack>
</section>

<style>
  .status {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-100) var(--wp-space-300);
  }

  .item {
    display: inline-flex;
    align-items: center;
    gap: var(--wp-space-100);
    color: var(--wp-sys-text-secondary);
  }

  [data-testid="take-anchor"] {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--wp-space-100);
  }
</style>
