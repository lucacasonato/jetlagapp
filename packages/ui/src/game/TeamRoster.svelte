<!--
  The teams of a game (04 §5.4, §5.9.11; the Game tab's Teams, 03 §2.7 G19,
  G34, §2.9.8): one grouped card a team, so every team is listed once. The
  header row has the team's mark and name, its side this run as a plain tag,
  and its score: the best run (or that it has none yet) and the runs played
  and left. Once a run is scored the teams are in the order the rules rank
  them, best single run first, and each header starts with its rank; at the
  end of the game the winner says so. The members are rows in the same card,
  each with the avatar and name, whether it is you or the host, the hider team's
  location anchor, and how fresh their location is where the viewer may see it
  (the screen leaves `location` out where not). A member of a hider team of
  several can make themself the anchor (`canTakeAnchor`). Every status has
  words: no border, ring or colour stands for a side.
-->
<script lang="ts">
  import type { Standings } from "@jetlag/rules";
  import VisuallyHidden from "../a11y/VisuallyHidden.svelte";
  import Button from "../actions/Button.svelte";
  import List from "../containers/List.svelte";
  import ListItem from "../containers/ListItem.svelte";
  import Stack from "../foundations/Stack.svelte";
  import Avatar from "../display/Avatar.svelte";
  import Tag from "../display/Tag.svelte";
  import Heading from "../foundations/Heading.svelte";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import { userText } from "../msg.ts";
  import { getGameContext, type ViewerRole } from "../context/game.ts";
  import { boardTime, type ScoreBoardRow, type ScoreBoardTeam, scoreBoardModel } from "../results/results.ts";
  import type { RosterPlayer, RosterTeam, RosterView, TeamRole } from "./game.ts";
  import TeamMark from "./TeamMark.svelte";

  interface Props {
    players: RosterView;
    /** From the rules' `rankTeams` or `standingsOf`. Without it the cards have no score. */
    standings?: Standings | undefined;
    /** The runs each team has played and has left, for the score. */
    scores?: readonly ScoreBoardTeam[] | undefined;
    /** The game is over: the winner is named. */
    gameEnded?: boolean;
    /** Defaults to the viewer of the game context, and to a seeker without one. */
    viewer?: ViewerRole | undefined;
    /** The anchor change is on its way. */
    takingAnchor?: boolean;
    onTakeAnchor?: (() => void) | undefined;
  }

  const {
    players,
    standings,
    scores = [],
    gameEnded = false,
    viewer,
    takingAnchor = false,
    onTakeAnchor,
  }: Props = $props();

  const STATE_KEYS: Record<TeamRole, string> = {
    hiding: "game.team.state.hiding",
    seeking: "game.team.state.seeking",
    spectating: "game.team.state.spectating",
  };

  const game = getGameContext();
  const model = $derived(
    standings === undefined
      ? undefined
      : scoreBoardModel(standings, scores, { viewer: viewer ?? game?.viewerRole ?? "seeker", gameEnded }),
  );
  const rowOf = $derived(new Map((model?.rows ?? []).map((row) => [row.team.id, row])));
  /** Ranks mean something once a run has a score. */
  const ranked = $derived(model?.rows.some((row) => row.scored) ?? false);
  // Ranked: in the rules' order, the teams the board does not know last.
  const teams = $derived.by((): readonly RosterTeam[] => {
    if (!ranked || model === undefined) return players.teams;
    const order = new Map(model.rows.map((row, index) => [row.team.id, index]));
    return [...players.teams].sort(
      (a, b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity),
    );
  });
</script>

{#snippet status(player: RosterPlayer)}
  <span class="status">
    {#if player.you}
      <span class="item"><Text msg={{ key: "game.player.you" }} role="caption" tone="secondary" /></span>
    {/if}
    {#if player.host}
      <span class="item"><Text msg={{ key: "game.player.host" }} role="caption" tone="secondary" /></span>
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

{#snippet score(row: ScoreBoardRow)}
  <span class="score">
    {#if row.scored && model !== undefined}
      <Text msg={{ key: "game.scoreBoard.best" }} role="caption" tone="secondary" />
      <span aria-hidden="true">
        <Text msg={{ key: "game.score.value", params: { value: boardTime(row.best, model.precision) } }} role="bodyStrong" tone="inherit" numeric />
      </span>
      <VisuallyHidden><Text msg={{ key: "game.score.value.spoken", params: { value: boardTime(row.best, model.precision) } }} role="body" tone="inherit" /></VisuallyHidden>
    {:else}
      <Text msg={{ key: "game.scoreBoard.noResult" }} role="caption" tone="secondary" />
    {/if}
  </span>
{/snippet}

<section data-testid="players" aria-labelledby="players-title">
  <Stack gap="200">
    <span id="players-title"><Heading msg={{ key: "game.players.title" }} level={2} /></span>
    <Stack gap="300">
      {#each teams as team (team.id)}
        {const row = $derived(rowOf.get(team.id))}
        <div
          class="team"
          data-team={team.id}
          data-role={team.role}
          data-rank={ranked ? row?.rank : undefined}
          data-winner={row?.winner || undefined}
        >
          <div class="head">
            <span class="mark"><TeamMark slot={team.slot} /></span>
            <span class="who">
              <span class="name">
                {#if ranked && row !== undefined}
                  <span class="rank">
                    <span aria-hidden="true"><Text msg={{ key: "game.scoreBoard.rank", params: { rank: row.rank } }} role="bodyStrong" tone="secondary" numeric /></span>
                    <VisuallyHidden><Text msg={{ key: "game.scoreBoard.rankSpoken", params: { rank: row.rank } }} role="body" tone="inherit" /></VisuallyHidden>
                  </span>
                {/if}
                <Text msg={userText(team.name)} role="bodyStrong" tone="inherit" maxLines={2} />
              </span>
              <span class="sub">
                {#if team.role !== undefined}
                  <Tag label={{ key: STATE_KEYS[team.role] }} />
                {/if}
                {#if row !== undefined}
                  <Text
                    msg={{ key: "game.scoreBoard.runs", params: { played: row.runsPlayed, remaining: row.runsRemaining } }}
                    role="caption"
                    tone="secondary"
                  />
                {:else}
                  <Text msg={{ key: "game.team.members", params: { count: team.members.length } }} role="caption" tone="secondary" />
                {/if}
                {#if row?.winner}
                  <Tag
                    label={{ key: model?.sharedWin ? "game.scoreBoard.sharedWin" : "game.scoreBoard.winner" }}
                    icon="game.trophy"
                  />
                {/if}
                {#if row?.tied}
                  <Tag label={{ key: "game.scoreBoard.tied" }} icon="ui.info" />
                {/if}
              </span>
            </span>
            {#if row !== undefined}{@render score(row)}{/if}
          </div>
          {#if team.members.length > 0}
            <div class="rows">
              <List label={userText(team.name)}>
                {#each team.members as player (player.id)}
                  <ListItem title={userText(player.name)}>
                    {#snippet leading()}
                      <Avatar name={userText(player.name)} src={player.src} size="sm" decorative />
                    {/snippet}
                    {#snippet detail()}
                      {@render status(player)}
                    {/snippet}
                  </ListItem>
                {/each}
              </List>
            </div>
          {/if}
          {#if team.role === "hiding" && players.canTakeAnchor}
            <div class="foot" data-testid="take-anchor">
              <Button
                variant="secondary"
                label={{ key: "game.players.takeAnchor" }}
                loading={takingAnchor}
                onPress={() => onTakeAnchor?.()}
              />
              <Text msg={{ key: "game.players.takeAnchorHint" }} role="caption" tone="secondary" />
            </div>
          {/if}
        </div>
      {/each}
    </Stack>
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

  /* One card a team: the team's header, then its players as rows between
     hairlines. The card has no outline. */
  .team {
    overflow: hidden;
    border-radius: var(--wp-radius-lg);
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-text-primary);
  }

  .head {
    display: flex;
    align-items: center;
    gap: var(--wp-space-300);
    padding: var(--wp-space-300) var(--wp-space-400);
  }

  /* The rank goes before the name, so the mark and the name stay in line
     with the avatars and names of the rows below. */
  .name {
    display: flex;
    align-items: baseline;
    gap: var(--wp-space-200);
    min-inline-size: 0;
  }

  .rank {
    flex: none;
  }

  /* As wide as a player's avatar, so the team's name lines up with the names
     below it. */
  .mark {
    display: inline-flex;
    flex: none;
    justify-content: center;
    inline-size: var(--wp-size-avatar-sm);
  }

  .who {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: var(--wp-space-100);
    min-inline-size: 0;
  }

  .sub {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--wp-space-100) var(--wp-space-200);
  }

  .score {
    display: flex;
    flex: none;
    flex-direction: column;
    align-items: flex-end;
    text-align: end;
  }

  .rows {
    border-block-start: 1px solid var(--wp-sys-border-subtle);
  }

  .foot {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--wp-space-100);
    padding: var(--wp-space-300) var(--wp-space-400);
    border-block-start: 1px solid var(--wp-sys-border-subtle);
  }
</style>
