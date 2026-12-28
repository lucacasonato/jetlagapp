<!--
  The persistent "You are hiding / seeking" strip (04 §5.4). It shows the role,
  the phase and the run ("Run 3 of 6"). A hider gets a private mark: "Seekers
  cannot see this". The end game is shown to seekers only when the room has
  `announceEndGameToSeekers` on (`announceEndGame`); otherwise a seeker's
  banner stays on "Seeking" and nothing tells them it began. The role is also
  an icon and a frame style (dashed for the hider), not just the accent.

  Layout: the first line is always the icon and the role. The second line is
  the phase as a small pill (paused has a pause icon, not an underline), the
  run and the private mark, aligned with the role text and wrapping from the
  start edge. The compact banner puts the phase after the role on one line.
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";

  type Phase = "hidingPeriod" | "betweenRuns" | "seeking" | "endGame" | "paused" | "move";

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
    betweenRuns: "game.roleBanner.phase.betweenRuns",
    seeking: "game.roleBanner.phase.seeking",
    endGame: "game.roleBanner.phase.endGame",
    paused: "game.roleBanner.phase.paused",
    move: "game.roleBanner.phase.move",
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

{#snippet phasePill()}
  <span class="phase">
    {#if shownPhase === "paused"}<Icon name="time.pause" size="sm" />{/if}
    <Text msg={{ key: PHASE_KEYS[shownPhase] }} role="label" tone="inherit" />
  </span>
{/snippet}

<div class="banner" role="region" aria-label={messages.resolve(name)} data-role={role} data-phase={shownPhase} data-compact={compact || undefined}>
  <span class="inner" aria-hidden="true">
    <span class="title">
      <Icon name={role === "hider" ? "game.eye" : "game.user"} size="md" />
      <Text msg={{ key: ROLE_KEYS[role] }} role="banner" tone="inherit" />
      {#if compact}{@render phasePill()}{/if}
    </span>
    {#if !compact}
      <span class="meta">
        {@render phasePill()}
        {#if withRun}
          <Text msg={{ key: "game.roleBanner.run", params: { index: runIndex, count: runCount } }} role="footnote" tone="inherit" numeric />
        {/if}
        {#if role === "hider"}
          <span class="private">
            <Icon name="ui.lock" size="sm" />
            <Text msg={{ key: "game.roleBanner.private" }} role="footnote" tone="inherit" />
          </span>
        {/if}
      </span>
    {/if}
  </span>
</div>

<style>
  .banner {
    box-sizing: border-box;
    padding: var(--wp-space-300) var(--wp-space-400);
    /* At the top of the screen (AppShell's strip) the colour runs under the
       status bar and the text starts below it. */
    padding-block-start: calc(var(--wp-space-300) + var(--wp-strip-inset-top, 0px));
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
    padding-block: var(--wp-space-200);
    padding-block-start: calc(var(--wp-space-200) + var(--wp-strip-inset-top, 0px));
  }

  .inner {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-100);
  }

  .title,
  .meta,
  .phase,
  .private {
    display: flex;
    align-items: center;
  }

  .title {
    flex-wrap: wrap;
    gap: var(--wp-space-100) var(--wp-space-200);
  }

  /* The second line starts under the role text, not under the icon. */
  .meta {
    flex-wrap: wrap;
    gap: var(--wp-space-100) var(--wp-space-300);
    padding-inline-start: calc(var(--wp-size-icon-md) + var(--wp-space-200));
  }

  .phase {
    gap: var(--wp-space-100);
    padding-block: var(--wp-space-050);
    padding-inline: var(--wp-space-300);
    border-radius: var(--wp-radius-pill);
    background: color-mix(in srgb, currentColor 18%, transparent);
  }

  /* A darker pill on the orange banner would drop the text below 4.5:1. */
  .banner[data-role="hider"] .phase {
    background: color-mix(in srgb, white 28%, transparent);
  }

  .banner[data-compact] .phase {
    margin-inline-start: var(--wp-space-100);
  }

  .private {
    gap: var(--wp-space-100);
  }
</style>
