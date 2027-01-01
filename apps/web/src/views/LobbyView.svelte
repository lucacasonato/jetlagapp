<!--
  The lobby (03 §4.4, L2): the room, an invite, the teams, the offline map,
  the readiness checks and "Before you start", with the actions for this
  player at the bottom. Teams form here and the host starts the game. The host
  can remove a team; a team with players asks first. A view:
  everything comes in as props, every action goes out as a callback.
-->
<script lang="ts">
  import {
    Banner,
    Button,
    Card,
    Dialog,
    Disclosure,
    EmptyState,
    getMessagesContext,
    Heading,
    LobbyTeamBoard,
    RoomSettingsSummary,
    Select,
    SizePill,
    Stack,
    Tag,
    Text,
    type TextContent,
  } from "@jetlag/ui";
  import BeforeYouStart from "./BeforeYouStart.svelte";
  import ConfirmSheet from "./ConfirmSheet.svelte";
  import DangerRow from "./DangerRow.svelte";
  import InviteSheet from "./InviteSheet.svelte";
  import type { Destination, InviteView, LobbyData } from "./lobby.ts";
  import OfflinePackCard from "./OfflinePackCard.svelte";
  import ReadinessList from "./ReadinessList.svelte";

  interface Props {
    data: LobbyData;
    invite: InviteView;
    /** Names of the changes in flight. */
    busy: ReadonlySet<string>;
    /** The last change that failed. */
    error?: TextContent | undefined;
    onMove: (userId: string, to: Destination) => void;
    onReady: (ready: boolean) => void;
    onAddTeam: () => void;
    onShuffle: () => void;
    onRemoveTeam: (teamId: string) => void;
    onStart: () => void;
    onOpenInvite: () => void;
    onCopy: (url: string) => void | Promise<void>;
    onShare?: ((url: string) => void) | undefined;
    onResetInvite: () => void;
    onRetryInvite: () => void;
    /** What the system says about notifications, while they are not on. */
    notifications?: "notAsked" | "denied" | undefined;
    /** The notifications row: the primer, or the system settings once it said no. */
    onNotifications?: (() => void) | undefined;
    onOpenSettings: () => void;
    onOpenRules: (href: string) => void;
    /** A player who is not the host leaves, after a hold or a swipe. */
    onLeaveRoom: () => void;
    onDismissError: () => void;
  }

  const {
    data,
    invite,
    busy,
    error,
    onMove,
    onReady,
    onAddTeam,
    onShuffle,
    onRemoveTeam,
    onStart,
    onOpenInvite,
    onCopy,
    onShare,
    onResetInvite,
    onRetryInvite,
    notifications,
    onNotifications,
    onOpenSettings,
    onOpenRules,
    onLeaveRoom,
    onDismissError,
  }: Props = $props();

  const messages = getMessagesContext();

  let inviteOpen = $state(false);
  let confirmOpen = $state(false);
  let leaveOpen = $state(false);
  /** The team the host is asked about, while the dialog is up. */
  let removing = $state<{ id: string; name: string; players: number } | undefined>();
  let removeOpen = $state(false);

  /** An empty team goes at once. One with players asks first. */
  function removeTeam(teamId: string): void {
    const entry = data.teams.find((t) => t.team.id === teamId);
    if (entry === undefined) return;
    if (entry.players.length === 0) {
      onRemoveTeam(teamId);
      return;
    }
    removing = { id: teamId, name: messages.resolve(entry.team.name), players: entry.players.length };
    removeOpen = true;
  }

  function confirmRemove(): void {
    if (removing !== undefined) onRemoveTeam(removing.id);
  }

  function openInvite(): void {
    inviteOpen = true;
    onOpenInvite();
  }

  const teamOptions = $derived([
    { value: "", label: { key: "lobby.teams.mineNone" } as TextContent },
    ...data.teams.map((entry) => ({ value: entry.team.id, label: entry.team.name })),
  ]);

  const startReason = $derived<TextContent | undefined>(
    data.canStart ? undefined : { key: "lobby.start.blocked" },
  );
  const starting = $derived(busy.has("start"));
</script>

<div class="lobby" data-testid="lobby">
  <div class="page">
    {#if error !== undefined}
      <div class="wide first">
        <Banner
          tone="danger"
          title={error}
          dismissible
          onDismiss={onDismissError}
        />
      </div>
    {/if}

    {#if notifications !== undefined && onNotifications !== undefined}
      <div class="wide first" data-testid="lobby-notifications" data-state={notifications}>
        {#if notifications === "denied"}
          <Banner
            tone="warning"
            title={{ key: "profile.notifications.permission.deniedTitle" }}
            body={{ key: "profile.notifications.permission.deniedBody" }}
            actions={[{ label: { key: "profile.notifications.permission.fix" }, onPress: onNotifications }]}
          />
        {:else}
          <Banner
            tone="info"
            title={{ key: "profile.notifications.permission.offTitle" }}
            body={{ key: "profile.notifications.permission.offBody" }}
            actions={[{ label: { key: "profile.notifications.permission.turnOn" }, onPress: onNotifications }]}
          />
        {/if}
      </div>
    {/if}

    <div class="main">
      <section class="teams" data-testid="teams">
        <Stack gap="300">
          <div class="head">
            <Stack gap="050">
              <Heading msg={{ key: "lobby.teams.heading" }} level={2} />
              <Text
                msg={{
                  key: "lobby.players.count",
                  params: { count: data.players.length, max: data.maxPlayers },
                }}
                role="callout"
                tone="secondary"
                as="p"
              />
            </Stack>
            {#if data.isHost}
              <div class="actions">
                <span data-testid="add-team">
                  <Button
                    label={{ key: "lobby.teams.add" }}
                    variant="secondary"
                    loading={busy.has("team")}
                    onPress={onAddTeam}
                  />
                </span>
                <span data-testid="shuffle-teams">
                  <Button
                    label={{ key: "lobby.teams.shuffle" }}
                    variant="secondary"
                    disabled={data.teams.length < 2}
                    loading={busy.has("shuffle")}
                    onPress={onShuffle}
                  />
                </span>
              </div>
            {/if}
          </div>

          {#if data.teams.length === 0}
            <EmptyState
              title={{ key: "lobby.teams.emptyTitle" }}
              body={{ key: "lobby.teams.emptyBody" }}
              level={3}
            />
          {:else}
            <LobbyTeamBoard
              teams={data.teams}
              unassigned={data.unassigned}
              editable={data.isHost}
              onMove={(userId, to) => onMove(userId, to)}
              onRemoveTeam={data.isHost ? removeTeam : undefined}
            />
          {/if}

          {#if !data.isHost && data.teams.length > 0}
            <div data-testid="my-team">
              <Select
                label={{ key: "lobby.teams.mine" }}
                options={teamOptions}
                value={data.viewerTeamId ?? ""}
                supportingText={{ key: "lobby.teams.mineHint" }}
                onChange={(value) => onMove(data.viewerId, value === "" ? null : value)}
              />
            </div>
          {/if}

          {#if data.soloWarning}
            <Banner tone="info" title={{ key: "lobby.teams.soloWarning" }} />
          {/if}
        </Stack>
      </section>

      <section class="ready" data-testid="readiness-section">
        <Card variant="outlined">
          <Stack gap="200">
            <Heading msg={{ key: "lobby.readiness.heading" }} level={2} />
            <ReadinessList items={data.readiness} />
          </Stack>
        </Card>
      </section>
    </div>

    <aside class="side">
      <section class="settings" data-testid="room-settings">
        <Card variant="outlined">
          <Stack gap="300">
            <div class="facts">
              <SizePill size={data.size} display="long" tone="outline" />
              <Tag label={{ key: `lobby.room.units.${data.units}` }} />
              <Tag
                label={{
                  key: "lobby.room.mapValue",
                  params: {
                    name: messages.resolve(data.settings.map.name),
                    version: data.settings.map.version,
                  },
                }}
                icon="ui.locationPin"
              />
            </div>
            <Disclosure title={{ key: "lobby.room.label" }} level={2}>
              <Stack gap="200">
                <RoomSettingsSummary room={data.settings} />
                <div data-testid="open-settings">
                  <Button
                    label={{ key: "lobby.room.openSettings" }}
                    variant="secondary"
                    onPress={onOpenSettings}
                  />
                </div>
              </Stack>
            </Disclosure>
          </Stack>
        </Card>
      </section>

      <section class="invite" data-testid="invite-card">
        <Card variant="outlined">
          <Stack gap="300">
            <Heading msg={{ key: "lobby.invite.heading" }} level={2} />
            <Text msg={{ key: "lobby.invite.body" }} role="body" as="p" />
            <div data-testid="open-invite">
              <Button label={{ key: "lobby.invite.open" }} icon="game.share" onPress={openInvite} />
            </div>
          </Stack>
        </Card>
      </section>

      <div class="pack"><OfflinePackCard pack={data.pack} /></div>
      <div class="before"><BeforeYouStart lines={data.before} onOpen={onOpenRules} /></div>
      {#if !data.isHost}
        <div class="leave" data-testid="leave-room">
          <DangerRow label={{ key: "lobby.leave.label" }} name="leave-room-row" onPress={() => (leaveOpen = true)} />
        </div>
      {/if}
    </aside>
  </div>

  <div class="bar" data-testid="lobby-bar">
    <div class="bar-inner">
      {#if !data.isHost}
        <p class="hint">
          <Text msg={{ key: "lobby.start.waiting" }} role="callout" tone="secondary" />
        </p>
      {:else if !data.canStart}
        <p class="hint">
          <Text msg={startReason ?? { key: "lobby.start.blocked" }} role="callout" tone="secondary" />
        </p>
      {/if}
      <div class="buttons">
        <span class="slot" data-testid="ready-button" data-ready={data.viewerReady}>
          <Button
            label={{ key: data.viewerReady ? "lobby.ready.undo" : "lobby.ready.mark" }}
            variant={data.viewerReady ? "secondary" : data.isHost ? "secondary" : "primary"}
            fullWidth
            loading={busy.has("ready")}
            onPress={() => onReady(!data.viewerReady)}
          />
        </span>
        {#if data.isHost}
          <span class="slot" data-testid="start-button" data-enabled={data.canStart}>
            <Button
              label={{ key: "lobby.start.button" }}
              fullWidth
              disabled={!data.canStart}
              disabledReason={startReason}
              loading={starting}
              onPress={() => (confirmOpen = true)}
            />
          </span>
        {/if}
      </div>
    </div>
  </div>
</div>

<InviteSheet
  bind:open={inviteOpen}
  {invite}
  roomName={data.name}
  host={data.isHost}
  {onCopy}
  {onShare}
  onReset={onResetInvite}
  onRetry={onRetryInvite}
  onDismiss={() => (inviteOpen = false)}
/>

<Dialog
  bind:open={confirmOpen}
  title={{ key: "lobby.start.confirmTitle" }}
  body={{ key: "lobby.start.confirmBody" }}
  actions={[
    { label: { key: "common.action.cancel" }, cancel: true },
    { label: { key: "lobby.start.button" }, onPress: onStart },
  ]}
/>

<ConfirmSheet
  bind:open={leaveOpen}
  title={{ key: "lobby.leave.title" }}
  label={{ key: "lobby.leave.label" }}
  consequence={{ key: "lobby.leave.consequence" }}
  disabled={busy.has("leave")}
  onConfirm={onLeaveRoom}
/>

{#if removing !== undefined}
  <Dialog
    bind:open={removeOpen}
    destructive
    title={{ key: "lobby.teams.removeTitle", params: { team: removing.name } }}
    body={{ key: "lobby.teams.removeBody", params: { count: removing.players } }}
    actions={[
      { label: { key: "common.action.cancel" }, cancel: true },
      { label: { key: "lobby.teams.removeConfirm" }, variant: "destructive", onPress: confirmRemove },
    ]}
  />
{/if}

<style>
  .lobby {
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
    max-inline-size: 72rem;
    margin-inline: auto;
    padding: var(--wp-space-400);
  }

  /* On a phone the sections run in one column in the order below. */
  .main,
  .side {
    display: contents;
  }

  .settings {
    order: 1;
  }

  .invite {
    order: 2;
  }

  .teams {
    order: 3;
  }

  .pack {
    order: 4;
  }

  .ready {
    order: 5;
  }

  .before {
    order: 6;
  }

  .first {
    order: 0;
  }

  .facts {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--wp-space-200);
  }

  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    justify-content: space-between;
    gap: var(--wp-space-300);
  }

  /* The last thing of the page, above the pinned foot. */
  .leave {
    order: 7;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-200);
  }

  /* The actions of this player stay in reach while the lists scroll. */
  .bar {
    position: sticky;
    inset-block-end: 0;
    z-index: 1;
    border-block-start: var(--wp-border-frame-chip) solid var(--wp-sys-border-default);
    background: var(--wp-sys-surface-raised);
    padding-block-end: var(
      --wp-safe-bottom,
      var(--wp-inset-bottom, env(safe-area-inset-bottom, 0px))
    );
  }

  .bar-inner {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    box-sizing: border-box;
    max-inline-size: 72rem;
    margin-inline: auto;
    padding: var(--wp-space-300) var(--wp-space-400);
  }

  .hint {
    margin: 0;
  }

  .buttons {
    display: flex;
    gap: var(--wp-space-300);
  }

  .slot {
    flex: 1 1 0;
    min-inline-size: 0;
  }

  @container (min-width: 56rem) {
    .bar-inner {
      flex-direction: row;
      align-items: center;
      justify-content: flex-end;
      gap: var(--wp-space-400);
    }

    .hint {
      flex: 1;
      text-align: end;
    }

    .buttons {
      flex: 0 0 auto;
    }

    .slot {
      flex: 0 0 auto;
      min-inline-size: 11rem;
    }

    .page {
      display: grid;
      grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
      align-items: start;
      gap: var(--wp-space-500);
    }

    .main,
    .side {
      display: flex;
      flex-direction: column;
      gap: var(--wp-space-400);
      min-inline-size: 0;
    }

    .wide {
      grid-column: 1 / -1;
    }
  }
</style>
