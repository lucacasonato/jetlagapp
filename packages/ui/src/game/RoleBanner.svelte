<!--
  The persistent "You are hiding / seeking" strip (04 §5.4). It shows the role,
  the phase and the run ("Run 3 of 6"). A hider gets a private mark: "Seekers
  cannot see this". The end game is shown to seekers only when the room has
  `announceEndGameToSeekers` on (`announceEndGame`); otherwise a seeker's
  banner stays on "Seeking" and nothing tells them it began. The role is also
  an icon and a frame style (dashed for the hider), not just the accent.
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";

  type Phase = "hidingPeriod" | "seeking" | "endGame" | "paused";

  interface Props {
    role: "hider" | "seeker" | "spectator";
    phase: Phase;
    runIndex?: number | undefined;
    runCount?: number | undefined;
    announceEndGame?: boolean;
    compact?: boolean;
  }

  const { role, phase, runIndex, runCount, announceEndGame = false, compact = false }: Props = $props();

  const ROLE_KEYS = {
    hider: "game.roleBanner.hiding",
    seeker: "game.roleBanner.seeking",
    spectator: "game.roleBanner.spectating",
  } as const;
  const PHASE_KEYS: Record<Phase, string> = {
    hidingPeriod: "game.roleBanner.phase.hidingPeriod",
    seeking: "game.roleBanner.phase.seeking",
    endGame: "game.roleBanner.phase.endGame",
    paused: "game.roleBanner.phase.paused",
  };

  const messages = getMessagesContext();
  // A seeker only learns of the end game when the room announces it.
  const shownPhase = $derived<Phase>(
    phase === "endGame" && role === "seeker" && !announceEndGame ? "seeking" : phase,
  );
  const withRun = $derived(runIndex !== undefined && runCount !== undefined);
  const name = $derived(
    withRun
      ? {
        key: "game.roleBanner.labelRun",
        params: {
          role: messages.resolve({ key: ROLE_KEYS[role] }),
          phase: messages.resolve({ key: PHASE_KEYS[shownPhase] }),
          index: runIndex,
          count: runCount,
        },
      }
      : {
        key: "game.roleBanner.label",
        params: {
          role: messages.resolve({ key: ROLE_KEYS[role] }),
          phase: messages.resolve({ key: PHASE_KEYS[shownPhase] }),
        },
      },
  );
</script>

<div class="banner" role="region" aria-label={messages.resolve(name)} data-role={role} data-phase={shownPhase} data-compact={compact || undefined}>
  <span class="inner" aria-hidden="true">
    <Icon name={role === "hider" ? "game.eye" : "game.user"} size="md" />
    <Text msg={{ key: ROLE_KEYS[role] }} role="banner" tone="inherit" />
    <Text msg={{ key: PHASE_KEYS[shownPhase] }} role="label" tone="inherit" />
    {#if withRun && !compact}
      <Text msg={{ key: "game.roleBanner.run", params: { index: runIndex, count: runCount } }} role="caption" tone="inherit" numeric />
    {/if}
    {#if role === "hider" && !compact}
      <span class="private">
        <Icon name="ui.lock" size="sm" />
        <Text msg={{ key: "game.roleBanner.private" }} role="caption" tone="inherit" />
      </span>
    {/if}
  </span>
</div>

<style>
  .banner {
    box-sizing: border-box;
    padding: var(--wp-space-200) var(--wp-space-400);
    background: var(--wp-sys-role-neutral-solid);
    color: var(--wp-sys-role-neutral-on-solid);
    border-block-end: var(--wp-border-frame-chip) solid transparent;
  }

  .banner[data-role="hider"] {
    background: var(--wp-sys-role-hider-solid);
    color: var(--wp-sys-role-hider-on-solid);
    border-block-end: var(--wp-border-frame-chip) dashed currentColor;
  }

  .banner[data-role="seeker"] {
    background: var(--wp-sys-role-seeker-solid);
    color: var(--wp-sys-role-seeker-on-solid);
  }

  .banner[data-compact] {
    padding-block: var(--wp-space-100);
  }

  .inner {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--wp-space-100) var(--wp-space-300);
  }

  .private {
    display: inline-flex;
    align-items: center;
    gap: var(--wp-space-100);
    margin-inline-start: auto;
  }

  .banner[data-phase="paused"] .inner {
    text-decoration: underline dashed;
    text-underline-offset: 0.2em;
  }
</style>
