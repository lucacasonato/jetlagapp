<!--
  One cast curse (03 §2.9.7, G15): the card with its effect, state and timers,
  and under it what its viewer can do. The seekers send evidence and mark it
  cleared, report failures and log the games the curse asks for. The hider
  reviews a claim and reports a failure too. A spectator reads. A view: props
  in, callbacks out (V2-17); the page and the blocking sheet both draw it.
-->
<script lang="ts">
  import { Banner, CurseCard, CurseHandling, CurseReview, Stack } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
  import type { CurseActions, CurseDetail } from "./curses.ts";

  interface Props {
    detail: CurseDetail;
    actions: CurseActions;
  }

  const { detail, actions }: Props = $props();

  let caption = $state("");

  // The hider reports a failure too; the rest is the seekers'.
  const hiderHandle = $derived(
    detail.handle.watch === undefined ? {} : { watch: detail.handle.watch },
  );
  const seekerHandle = $derived(
    detail.viewer === "seeker" ? detail.handle : hiderHandle,
  );
  const handling = $derived(
    detail.live && detail.viewer !== "spectator" &&
      Object.keys(seekerHandle).length > 0 &&
      !(detail.viewer === "hider" && detail.handle.watch === undefined),
  );
</script>

<div class="detail" data-testid="curse-detail" data-curse={detail.id} data-state={detail.state}>
  <Stack gap="400">
    <CurseCard
      name={detail.name}
      text={detail.text}
      clarification={detail.clarification}
      state={detail.state}
      variant="full"
      framed={false}
      viewer={detail.viewer === "hider" ? "hider" : "seeker"}
      blocks={detail.blocks}
      castBy={detail.castBy}
      castAt={detail.castAt}
      cost={{
        evidence: detail.costEvidence,
        record: detail.costRecord,
        dice: detail.costDice,
      }}
      conditions={detail.conditions}
      clearEvidence={detail.claimEvidence}
      timers={detail.timers}
      counters={detail.counters}
      penalty={detail.penalty}
    />

    {#if detail.withoutCheck}
      <Banner tone="warning" title={ref("game.curse.withoutCheck.title")} body={ref("game.curse.withoutCheck.body")} />
    {/if}

    {#if detail.viewer === "hider" && detail.claim !== undefined && detail.live}
      <CurseReview
        by={detail.claim.by}
        at={detail.claim.at}
        evidence={detail.claimEvidence}
        autoConfirm={detail.claim.autoConfirm}
        status={detail.status}
        onConfirm={actions.onConfirm}
        onDispute={actions.onDispute}
      />
    {/if}

    {#if handling}
      <CurseHandling
        handle={seekerHandle}
        evidence={detail.evidence}
        bind:caption
        offline={detail.offline}
        status={detail.status}
        categories={detail.categories}
        onRequest={actions.onRequest}
        onRemove={actions.onRemove}
        onRetry={actions.onRetry}
        onClaim={() => {
          actions.onClaim(caption);
          caption = "";
        }}
        onDwell={actions.onDwell}
        onSatisfy={() => {
          actions.onSatisfy(caption);
          caption = "";
        }}
        onWatch={actions.onWatch}
        onHangmanLost={actions.onHangmanLost}
        onDoorway={actions.onDoorway}
        onForced={actions.onForced}
        onMapping={actions.onMapping}
        onRoll={actions.onRoll}
      />
    {/if}
  </Stack>
</div>

<style>
  .detail {
    box-sizing: border-box;
    inline-size: 100%;
    max-inline-size: 40rem;
    margin-inline: auto;
    padding: var(--wp-space-400);
  }
</style>
