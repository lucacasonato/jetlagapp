<!--
  The body of the Questions tab (controller, 03 §5.5): follows the questions
  controller of the open game and hands what it holds to the views. Tab,
  chosen category and filter are the screen's own and live here.
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { systemLocalClock } from "@jetlag/client";
  import type { QuestionCategory } from "@jetlag/rules";
  import { onMount } from "svelte";
  import { getAppContext } from "./context.ts";
  import { browserLocation } from "./controllers/ask-location.ts";
  import {
    QuestionsController,
    type QuestionsSnapshot,
  } from "./controllers/questions.ts";
  import { getGameRuntime } from "./game-runtime.ts";
  import { fill } from "./screens.ts";
  import AskSheet from "../views/AskSheet.svelte";
  import QuestionsView from "../views/QuestionsView.svelte";
  import WhatCountsSheet from "../views/WhatCountsSheet.svelte";

  const { app } = getAppContext();
  const runtime = getGameRuntime();

  const controller = new QuestionsController({
    game: runtime.controller,
    maps: app.maps,
    location: browserLocation({
      geolocation: typeof navigator === "undefined"
        ? undefined
        : navigator.geolocation,
      serverNow: () => app.http.serverClock.now(),
      localNow: () => systemLocalClock.wall(),
    }),
  });

  let snapshot = $state.raw<QuestionsSnapshot>(controller.snapshot());
  let tab = $state<"ask" | "history">("ask");
  let selected = $state<QuestionCategory | undefined>(undefined);
  let filter = $state<QuestionCategory | undefined>(undefined);

  // The history says "8 minutes ago" against a clock that moves.
  let clock = $state(app.http.serverClock.now());
  onMount(() => {
    const timer = setInterval(() => {
      clock = app.http.serverClock.now();
    }, 1000);
    const off = controller.onChange(() => {
      snapshot = controller.snapshot();
    });
    controller.start();
    return () => {
      clearInterval(timer);
      off();
      controller.stop();
    };
  });

  const ready = $derived(snapshot.kind === "ready" ? snapshot : undefined);
  const game = $derived(
    runtime.snapshot.kind === "ready" ? runtime.snapshot : undefined,
  );

  function openQuestion(id: string): void {
    // A question still in the outbox has no page yet.
    if (ready?.history.find((q) => q.id === id)?.state === "queued") return;
    void goto(fill("/games/:gameId/questions/:questionId", {
      ...page.params,
      questionId: id,
    }));
  }
</script>

{#if ready !== undefined}
  <QuestionsView
    {tab}
    catalog={ready.catalog}
    history={ready.history}
    now={Temporal.Instant.compare(clock, ready.now) > 0 ? clock : ready.now}
    {selected}
    {filter}
    thermometer={ready.thermometer}
    canAsk={ready.canAsk}
    noTentacles={game?.facts.settings.size === "S"}
    onTab={(next) => (tab = next)}
    onSelect={(category) => (selected = category)}
    onFilter={(category) => (filter = category)}
    onAsk={(id) => controller.open(id)}
    onWhatCounts={(id) => controller.showWhatCounts(id)}
    onOpenQuestion={openQuestion}
    onFinishThermometer={() => void controller.finishThermometer()}
    onCancelThermometer={() => void controller.cancelThermometer()}
    onRetryLocation={() => controller.refreshLocation()}
    onMapRules={() => void goto(fill("/games/:gameId/map-rules/:categoryId?", page.params))}
  />
  <AskSheet
    draft={ready.draft}
    onDistanceChange={(value) => controller.setDistance(value)}
    onSend={() => void controller.send()}
    onClose={() => controller.close()}
    onRetryLocation={() => controller.refreshLocation()}
  />
  <WhatCountsSheet
    counts={ready.whatCounts}
    onClose={() => controller.hideWhatCounts()}
  />
{/if}
