<!--
  The Corrections screen (controller, 03 §5.13, G19, G33): the requests that
  wait for a decision, the disputes and everything that was closed. The
  button that starts a request is pinned at the bottom of the screen, where
  the thumb is, on every look. It reads the folded state of the viewer and
  sends through the correction desk.
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { Button, CorrectionsPanel, getMessagesContext } from "@jetlag/ui";
  import { deriveCorrections } from "./controllers/correction-model.ts";
  import { getGameRuntime } from "./game-runtime.ts";
  import { fill, ref } from "./screens.ts";
  import GameTabLayout from "../views/GameTabLayout.svelte";
  import GameStateFrame from "../views/GameStateFrame.svelte";
  import Screen from "./Screen.svelte";

  const runtime = getGameRuntime();
  const { corrections } = runtime;
  const messages = getMessagesContext();

  const ready = $derived(
    runtime.snapshot.kind === "ready" ? runtime.snapshot : undefined,
  );
  const status = $derived(runtime.correctionStatus);
  const view = $derived(
    ready === undefined ? undefined : deriveCorrections(ready.state, {
      viewer: ready.facts.viewer,
      facts: ready.facts,
      now: runtime.now,
      resolve: (r) => messages.resolve(r),
      records: ready.records,
      overrides: status.overrides,
    }),
  );
  // A spectator watches: they have no request to make.
  const player = $derived(
    ready !== undefined && ready.model.role !== "spectator",
  );

  /** A dispute names its subject: the request starts from it. */
  function proposeFor(disputeId: string): void {
    const dispute = ready?.state.corrections.disputes.find((d) =>
      d.id === disputeId
    );
    if (dispute !== undefined) corrections.openFor(disputeId, dispute.subject);
  }
</script>

<Screen id="gameCorrections">
  {#if view === undefined}
    <GameStateFrame state="loading" />
  {:else}
    <GameTabLayout actions={player ? actions : undefined}>
      <CorrectionsPanel
        {view}
        onApprove={(id) => void corrections.approve(id)}
        onReject={(id) => void corrections.reject(id)}
        onOverride={(id) => void corrections.override(id)}
        onProposeFor={proposeFor}
        onWithdrawDispute={(id) => void corrections.withdrawDispute(id)}
        onDismiss={(id) => void corrections.dismiss(id)}
        onOpenAudit={() =>
        void goto(fill("/games/:gameId/audit", page.params))}
      />
    </GameTabLayout>
  {/if}
</Screen>

{#snippet actions()}
  <div data-testid="propose-correction">
    <Button
      label={ref("game.corrections.propose")}
      size="lg"
      fullWidth
      onPress={() => corrections.open()}
    />
  </div>
{/snippet}
