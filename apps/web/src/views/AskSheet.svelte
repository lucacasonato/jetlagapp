<!--
  The question being written (03 §2.9.3, G5): the sentence as it will be asked,
  where it is asked from, what it costs, the map features the answer comes
  from, and why it cannot be sent when it cannot. For a thermometer this is
  the first phase, which starts it. A view: props in, callbacks out (V2-17).
-->
<script lang="ts">
  import {
    AnswerExplanationVisual,
    Banner,
    QuestionComposer,
    Sheet,
    Stack,
    Text,
  } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
  import LocationNote from "./LocationNote.svelte";
  import type { DraftView } from "./questions.ts";

  interface Props {
    /** The question being written, or nothing while the sheet is closed. */
    draft: DraftView | undefined;
    onDistanceChange: (value: number) => void;
    onSend: () => void;
    onClose: () => void;
    onRetryLocation: () => void;
  }

  const { draft, onDistanceChange, onSend, onClose, onRetryLocation }: Props =
    $props();

  // The sheet leaves with its content, so keep the last question while it goes.
  // It leaves without the spinner of a sending button: the sheet unmounts when
  // every animation inside it has finished, and a spinner never does.
  let shown = $state.raw<DraftView | undefined>(undefined);
  $effect(() => {
    if (draft !== undefined) shown = draft;
  });
  const view = $derived(
    draft ??
      (shown === undefined || shown.state !== "sending"
        ? shown
        : { ...shown, state: "valid" as const }),
  );
</script>

<Sheet
  open={draft !== undefined}
  title={ref(
    view?.mode === "start"
      ? "game.questions.sheet.start"
      : "game.questions.sheet.ask",
  )}
  size="fit"
  onDismiss={onClose}
>
  {#if view !== undefined}
    <!-- A sheet is drawn outside the role's theme: it takes the seekers' accent here. -->
    <div class="seekers" data-testid="ask-sheet" data-state={view.state}>
      <Stack gap="300">
        {#if view.map === "unavailable"}
          <Banner
            tone="info"
            title={ref("game.questions.map.unavailableTitle")}
            body={ref("game.questions.map.unavailableBody")}
          />
        {/if}
        <QuestionComposer
          bare
          question={view.question}
          state={view.state}
          incompleteReason={view.incompleteReason}
          blockedReason={view.blockedReason}
          customDistance={view.customDistance}
          costPreview={view.cost}
          uses={view.uses}
          sendLabel={view.mode === "start"
          ? ref("game.questions.start")
          : undefined}
          {onDistanceChange}
          {onSend}
        >
          {#snippet location()}
            <div class="where">
              <LocationNote location={view.location} onRetry={onRetryLocation} />
              {#if view.mode === "start" && view.question.distance !== undefined}
                <Text
                  msg={ref("game.questions.thermo.startHint", {
                    distance: view.question.distance,
                  })}
                  role="callout"
                  tone="secondary"
                  as="p"
                />
              {/if}
            </div>
          {/snippet}
          {#snippet preview()}
            {#if view.preview !== undefined}
              <div
                class="preview"
                data-testid="ask-preview"
                data-variant={view.preview.overlay.geometry.variant}
                data-mode={view.preview.overlay.mode}
              >
                <AnswerExplanationVisual
                  scene={view.preview.scene}
                  basemap={view.preview.basemap}
                  overlay={view.preview.overlay}
                  description={view.preview.description}
                  excluded={view.preview.excluded}
                  outcomes={view.preview.outcomes}
                  variant="mini"
                />
              </div>
            {/if}
          {/snippet}
        </QuestionComposer>
        {#if view.notice !== undefined}
          <div data-testid="ask-notice">
            <Banner
              tone="warning"
              title={ref("game.questions.notice.title")}
              body={view.notice}
              urgent
            />
          </div>
        {/if}
      </Stack>
    </div>
  {/if}
</Sheet>

<style>
  .seekers {
    --wp-accent: var(--wp-sys-role-seeker-accent);
    --wp-on-accent: var(--wp-sys-role-seeker-on-accent);
    --wp-accent-container: var(--wp-sys-role-seeker-container);
    --wp-on-accent-container: var(--wp-sys-role-seeker-on-container);
    --wp-accent-solid: var(--wp-sys-role-seeker-solid);
    --wp-on-accent-solid: var(--wp-sys-role-seeker-on-solid);
    padding-block-end: var(--wp-space-400);
  }

  .where {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
  }
</style>
