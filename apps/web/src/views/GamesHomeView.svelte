<!--
  The Games tab (03 §2.2, H1): a game that is running comes first as a card
  with the way back in, then upcoming and past games as rows of a grouped
  list. A view: everything comes in as props, every action goes out as a
  callback.

  Where the actions sit follows the platform. On a phone they stay at the
  bottom of the screen above the tab bar, in reach of the thumb: a slim bar
  on iOS and the web, an extended FAB on Android. From a wide window they
  move to the head of the page over one centred column.
-->
<script lang="ts">
  import {
    Avatar,
    Banner,
    Button,
    Card,
    Disclosure,
    EmptyState,
    ErrorState,
    FAB,
    Heading,
    List,
    ListItem,
    ListSection,
    RunClock,
    Text,
    type TextContent,
    useLook,
  } from "@jetlag/ui";
  import type { HomeRow, HomeView, LiveCard, LiveFacts } from "./games-home.ts";
  import LiveHiding from "./LiveHiding.svelte";

  const ROLE_KEYS = {
    hider: "game.roleBanner.hiding",
    seeker: "game.roleBanner.seeking",
    spectator: "game.roleBanner.spectating",
  } as const;
  const PHASE_KEYS = {
    hidingPeriod: "game.roleBanner.phase.hidingPeriod",
    betweenRuns: "game.roleBanner.phase.betweenRuns",
    seeking: "game.roleBanner.phase.seeking",
    endGame: "game.roleBanner.phase.endGame",
    paused: "game.roleBanner.phase.paused",
    move: "game.roleBanner.phase.move",
  } as const;

  interface Props {
    view: HomeView;
    /** What the games themselves know, by room id. */
    facts: (id: string) => LiveFacts | undefined;
    onOpen: (href: string) => void;
    onCreate: () => void;
    onJoin: () => void;
    onUnlock: () => void;
    onRetry: () => void;
    /** A note left by another screen, such as a room that was deleted. */
    notice?: TextContent | undefined;
    onDismissNotice?: (() => void) | undefined;
  }

  const {
    view,
    facts,
    onOpen,
    onCreate,
    onJoin,
    onUnlock,
    onRetry,
    notice,
    onDismissNotice,
  }: Props = $props();

  const look = useLook();
  const empty = $derived(
    view.live.length + view.upcoming.length + view.past.length === 0,
  );
  const create = $derived(view.create === "open" ? onCreate : onUnlock);
  const locked = $derived(view.create === "locked");
  const hidden = $derived(view.create === "hidden");
</script>

{#snippet hero(card: LiveCard, game: LiveFacts | undefined)}
  <li class="hero" data-testid="room-card" data-room-id={card.id} data-live>
    <Card variant="elevated">
      <div class="hero-body">
        <Heading msg={card.name} level={3} />
        {#if game !== undefined}
          <!-- Between runs nobody hides or seeks yet: the pill is neutral. -->
          <p
            class="status"
            data-role={game.phase === "betweenRuns" ? "neutral" : game.role}
            data-testid="live-status"
          >
            <span class="dot" aria-hidden="true"></span>
            <Text
              msg={game.phase === "betweenRuns"
              ? { key: "games.home.live.statusPhase", params: { phase: { key: PHASE_KEYS[game.phase] } } }
              : game.phase === "move" && game.role === "hider"
              ? { key: "games.home.live.moving" }
              : {
                key: "games.home.live.status",
                params: {
                  role: { key: ROLE_KEYS[game.role] },
                  phase: { key: PHASE_KEYS[game.phase] },
                },
              }}
              role="callout"
              tone="inherit"
            />
          </p>
          {#if game.hiding !== undefined}
            <LiveHiding
              role={game.role}
              deadline={game.hiding.deadline}
              remainingAtPause={game.hiding.remainingAtPause}
            />
          {:else if game.next !== undefined}
            <LiveHiding
              role={game.role}
              kind="next"
              deadline={game.next.deadline}
              remainingAtPause={game.next.remainingAtPause}
            />
          {:else if game.move !== undefined}
            <LiveHiding
              role={game.role}
              kind="move"
              deadline={game.move.deadline}
              remainingAtPause={game.move.remainingAtPause}
            />
          {:else if game.clock !== undefined}
            <div data-testid="live-clock">
              <RunClock
                state={game.clock.state}
                elapsed={game.clock.elapsed}
                runningSince={game.clock.runningSince}
                variant={game.role === "hider" ? "compact" : "seekerView"}
                viewer={game.role}
              />
            </div>
          {/if}
        {/if}
        <Button
          label={{ key: "games.home.return" }}
          variant="primary"
          fullWidth
          onPress={() => onOpen(card.href)}
        />
      </div>
    </Card>
  </li>
{/snippet}

{#snippet badge(row: HomeRow)}
  <span class="badge" aria-hidden="true">{row.badge}</span>
{/snippet}

{#snippet people(row: HomeRow)}
  <span class="stack" data-testid="row-players">
    {#each row.players as player (player.id)}
      <span class="av"><Avatar name={player.name} size="sm" decorative /></span>
    {/each}
    {#if row.more > 0}
      <span class="more">
        <Text msg={{ key: "games.home.more", params: { count: row.more } }} role="label" tone="secondary" numeric />
      </span>
    {/if}
  </span>
{/snippet}

{#snippet rows(list: readonly HomeRow[], label: string)}
  <List label={{ key: label }}>
    <ListSection>
      {#each list as row (row.id)}
        <ListItem
          title={row.title}
          subtitle={row.subtitle}
          chevron
          onPress={() => onOpen(row.href)}
        >
          {#snippet leading()}{@render badge(row)}{/snippet}
          {#snippet trailing()}{@render people(row)}{/snippet}
        </ListItem>
      {/each}
    </ListSection>
  </List>
{/snippet}

{#snippet actions(where: string)}
  <span class="slot" data-kind="join" data-testid={`join-room-${where}`}>
    <Button
      label={{ key: "games.home.join" }}
      variant={where === "bar" || look.value === "android" ? "tertiary" : "secondary"}
      onPress={onJoin}
    />
  </span>
  {#if !hidden}
    <span class="slot" data-kind="create" data-testid={`create-room-${where}`}>
      <Button
        label={{ key: "games.home.create" }}
        icon={locked ? "ui.lock" : undefined}
        variant={locked ? "secondary" : "primary"}
        onPress={create}
      />
    </span>
  {/if}
{/snippet}

<div class="home" data-testid="games-home" data-look={look.value} data-empty={empty || undefined}>
  <div class="page">
    {#if notice !== undefined}
      <div data-testid="games-notice">
        <Banner tone="info" title={notice} dismissible onDismiss={onDismissNotice} />
      </div>
    {/if}
    {#if view.failed === true}
      <div class="head" data-testid="games-actions">
        <span class="head-title"><Heading msg={{ key: "games.home.title" }} level={2} /></span>
        <span class="head-actions">{@render actions("head")}</span>
      </div>
      <div data-testid="games-failed">
        <ErrorState
          title={{ key: "games.home.errorTitle" }}
          body={{ key: "games.home.errorBody" }}
          {onRetry}
        />
      </div>
    {:else if empty}
      <div class="empty" data-testid="games-empty">
        <EmptyState
          title={{ key: "games.home.emptyTitle" }}
          body={{ key: view.create === "open" ? "games.home.emptyBody" : "games.home.emptyLockedBody" }}
          action={view.create === "open"
          ? { label: { key: "games.home.create" }, onPress: onCreate, variant: "primary" }
          : { label: { key: "games.home.join" }, onPress: onJoin, variant: "primary" }}
        />
        <div class="below" data-testid="empty-actions">
          {#if view.create === "open"}
            <Button label={{ key: "games.home.join" }} variant="secondary" onPress={onJoin} />
          {:else if locked}
            <Button label={{ key: "games.home.unlockLink" }} variant="tertiary" onPress={onUnlock} />
          {/if}
        </div>
      </div>
    {:else}
      <div class="head" data-testid="games-actions">
        <span class="head-title"><Heading msg={{ key: "games.home.title" }} level={2} /></span>
        <span class="head-actions">{@render actions("head")}</span>
      </div>

      <div class="sections">
        {#if view.live.length > 0}
          <section class="section" data-testid="games-live">
            <Heading msg={{ key: "games.home.live" }} level={2} />
            <ul class="heroes">
              {#each view.live as card (card.id)}
                {@render hero(card, facts(card.id))}
              {/each}
            </ul>
          </section>
        {/if}

        {#if view.upcoming.length > 0}
          <section class="section" data-testid="games-upcoming">
            <Heading msg={{ key: "games.home.upcoming" }} level={2} />
            {@render rows(view.upcoming, "games.home.upcoming")}
          </section>
        {/if}

        {#if view.past.length > 0}
          <section class="section" data-testid="games-past">
            <Disclosure title={{ key: "games.home.past" }} level={2}>
              {@render rows(view.past, "games.home.past")}
            </Disclosure>
          </section>
        {/if}
      </div>
    {/if}
  </div>

  {#if !empty || view.failed === true}
    <div class="bar" data-testid="games-bar">
      {#if look.value === "android" && !hidden}
        <div class="fab">
          <FAB
            icon={locked ? "ui.lock" : "ui.add"}
            label={{ key: "games.home.create" }}
            extended
            onPress={create}
          />
        </div>
      {:else}
        <div class="bar-inner">
          {@render actions("bar")}
        </div>
      {/if}
    </div>
  {/if}
</div>

<style>
  .home {
    container-type: inline-size;
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    min-block-size: 100%;
  }

  .page {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: var(--wp-space-400);
    box-sizing: border-box;
    inline-size: 100%;
    max-inline-size: 45rem;
    margin-inline: auto;
    padding: var(--wp-space-400);
  }

  .sections {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-500);
  }

  .section {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
  }

  .heroes {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  /* The role as a small label: a dot in the role's colour, the role, the phase. */
  .status {
    display: inline-flex;
    align-items: center;
    gap: var(--wp-space-200);
    margin: 0;
    color: var(--wp-sys-text-primary);
  }

  .dot {
    flex: none;
    inline-size: 0.625rem;
    block-size: 0.625rem;
    border-radius: 50%;
    background: var(--wp-sys-role-neutral-solid);
  }

  .status[data-role="hider"] .dot {
    background: var(--wp-sys-role-hider-solid);
  }

  .status[data-role="seeker"] .dot {
    background: var(--wp-sys-role-seeker-solid);
  }

  .hero-body {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
    padding: var(--wp-space-200);
  }

  .badge {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    inline-size: 2.5rem;
    block-size: 2.5rem;
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-surface-sunken);
    color: var(--wp-sys-text-secondary);
    font-weight: 600;
    font-size: 0.875rem;
    letter-spacing: 0.02em;
  }

  .stack {
    display: inline-flex;
    align-items: center;
    padding-inline-start: var(--wp-space-200);
  }

  .av {
    display: inline-flex;
    margin-inline-start: calc(var(--wp-space-200) * -1);
    border-radius: 50%;
    box-shadow: 0 0 0 2px var(--wp-sys-surface-raised);
  }

  .more {
    margin-inline-start: var(--wp-space-100);
  }

  .empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--wp-space-200);
    padding-block-start: var(--wp-space-600);
  }

  .below {
    display: flex;
    justify-content: center;
  }

  .slot {
    flex: 0 0 auto;
  }

  /* On a phone the actions are in the bar and stay in reach while the list scrolls. */
  .head-title {
    display: none;
  }

  .head {
    display: none;
  }

  /* Android keeps Create in the FAB and Join at the head of the page. */
  .home[data-look="android"] .head {
    display: flex;
    justify-content: flex-end;
  }

  .home[data-look="android"] .head [data-kind="create"] {
    display: none;
  }

  .bar {
    position: sticky;
    inset-block-end: 0;
    z-index: 1;
    padding-block-end: var(
      --wp-safe-bottom,
      var(--wp-inset-bottom, env(safe-area-inset-bottom, 0px))
    );
  }

  /* A floating group, not a band: the list fades out under it into the
     page's own surface, as content does under iOS's floating controls, and
     the actions sit right above the tab bar. */
  .bar-inner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--wp-space-200);
    box-sizing: border-box;
    padding: var(--wp-space-400) var(--wp-space-400) var(--wp-space-200);
    background: linear-gradient(
      to bottom,
      color-mix(in srgb, var(--wp-sys-surface-base) 0%, transparent),
      var(--wp-sys-surface-base) var(--wp-space-400)
    );
  }

  /* Both actions sit on the page's 16 pt inset: a text button's own padding
     is taken back at the edge, so its word lines up with the content. */
  .bar-inner [data-kind="join"] {
    margin-inline-start: calc(var(--wp-space-300) * -1);
  }

  .bar-inner [data-kind="create"] {
    margin-inline-end: 0;
  }

  .fab {
    display: flex;
    justify-content: flex-end;
    padding: var(--wp-space-400);
    pointer-events: none;
  }

  .fab > :global(*) {
    pointer-events: auto;
  }

  @container (min-width: 56rem) {
    .head,
    .home[data-look="android"] .head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--wp-space-300);
    }

    .head-title {
      display: block;
    }

    .head-actions {
      display: inline-flex;
      gap: var(--wp-space-300);
    }

    .home[data-look="android"] .head [data-kind="create"] {
      display: block;
    }

    .bar {
      display: none;
    }

    .page {
      gap: var(--wp-space-500);
      padding: var(--wp-space-600);
    }
  }
</style>
