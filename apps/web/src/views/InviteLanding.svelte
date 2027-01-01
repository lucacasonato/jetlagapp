<!--
  What an invite link opens (03 §2.2, H3): the room it is for, and a way in.
  The link itself is anonymous, so this is shown after sign-in. A view: the
  controller says what the invite answered.
-->
<script lang="ts">
  import {
    Banner,
    Button,
    Card,
    EmptyState,
    ErrorState,
    Heading,
    KeyValue,
    SizePill,
    Skeleton,
    Stack,
    type TextContent,
  } from "@jetlag/ui";
  import type { LandingView } from "./join.ts";

  interface Props {
    landing: LandingView;
    onJoin: () => void;
    onNotNow: () => void;
    onEnterCode: () => void;
    onRetry: () => void;
  }

  const { landing, onJoin, onNotNow, onEnterCode, onRetry }: Props = $props();

  const items = $derived.by(() => {
    if (landing.kind !== "ready") return [];
    const rows: { key: TextContent; value: TextContent; numeric?: boolean }[] = [
      { key: { key: "games.join.landing.host" }, value: landing.host },
      {
        key: { key: "games.join.landing.players" },
        value: {
          key: "games.join.landing.playersValue",
          params: { count: landing.count, max: landing.max },
        },
        numeric: true,
      },
    ];
    if (landing.mapTitle !== undefined) {
      rows.push({ key: { key: "games.join.landing.map" }, value: landing.mapTitle });
    }
    if (landing.startsAt !== undefined) {
      rows.push({
        key: { key: "games.join.landing.starts" },
        value: {
          key: "games.join.landing.startsValue",
          params: { at: landing.startsAt },
        },
        numeric: true,
      });
    }
    return rows;
  });
</script>

<div class="landing" data-testid="invite-landing" data-state={landing.kind}>
  {#if landing.kind === "loading"}
    <Skeleton shape="card" label={{ key: "common.state.loading" }} />
  {:else if landing.kind === "ready"}
    <Card variant="elevated">
      <Stack gap="400">
        <Stack gap="100">
          <Heading msg={landing.name} level={2} />
          <div><SizePill size={landing.size} display="long" tone="outline" /></div>
        </Stack>
        <KeyValue {items} layout="stacked" />
        {#if landing.error !== undefined}
          <Banner tone="danger" title={landing.error} />
        {/if}
        <Stack gap="200">
          <div data-testid="join-room">
            <Button
              label={{ key: "games.join.landing.join" }}
              size="lg"
              fullWidth
              loading={landing.joining}
              onPress={onJoin}
            />
          </div>
          <div data-testid="not-now">
            <Button
              label={{ key: "games.join.landing.notNow" }}
              variant="tertiary"
              fullWidth
              disabled={landing.joining}
              onPress={onNotNow}
            />
          </div>
        </Stack>
      </Stack>
    </Card>
  {:else if landing.kind === "started"}
    <EmptyState
      icon="ui.lock"
      title={{ key: "games.join.landing.startedTitle" }}
      body={{ key: "games.join.landing.startedBody" }}
      action={{ label: { key: "common.action.goToGames" }, onPress: onNotNow }}
    />
  {:else if landing.kind === "deleted"}
    <EmptyState
      icon="ui.error"
      title={{ key: "games.join.landing.deletedTitle" }}
      body={{ key: "games.join.landing.deletedBody" }}
      action={{ label: { key: "common.action.goToGames" }, onPress: onNotNow }}
    />
  {:else if landing.kind === "full"}
    <EmptyState
      icon="ui.lock"
      title={{ key: "games.join.landing.fullTitle" }}
      body={{ key: "games.join.landing.fullBody" }}
      action={{ label: { key: "common.action.goToGames" }, onPress: onNotNow }}
    />
  {:else if landing.kind === "invalid"}
    <EmptyState
      icon="ui.error"
      title={{ key: "games.join.landing.invalidTitle" }}
      body={{ key: "error.invite.invalid" }}
      action={{ label: { key: "games.join.landing.enterCode" }, onPress: onEnterCode }}
    />
  {:else}
    <ErrorState
      title={{ key: "games.join.landing.failedTitle" }}
      body={landing.error}
      onRetry={onRetry}
    />
  {/if}
</div>

<style>
  .landing {
    box-sizing: border-box;
    inline-size: 100%;
    max-inline-size: 28rem;
    margin-inline: auto;
    padding: var(--wp-space-400);
    padding-block-start: var(--wp-space-600);
  }
</style>
