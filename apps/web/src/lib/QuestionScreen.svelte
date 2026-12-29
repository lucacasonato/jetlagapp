<!--
  The page of one question (controller, 03 §5.6): follows the detail
  controller of the open game and hands what it holds to the views. The hider
  answers here; the seekers read the card, the photo and their part of a
  Randomize. A question that is not in this viewer's run answers like a route
  that does not exist (03 §1.4).
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { systemLocalClock } from "@jetlag/client";
  import { onMount } from "svelte";
  import { getAppContext } from "./context.ts";
  import { browserLocation } from "./controllers/ask-location.ts";
  import {
    type DetailSnapshot,
    QuestionDetailController,
  } from "./controllers/question-detail.ts";
  import { getGameRuntime } from "./game-runtime.ts";
  import { originOf, questionPath, ref } from "./screens.ts";
  import ErrorFrame from "../views/ErrorFrame.svelte";
  import GameStateFrame from "../views/GameStateFrame.svelte";
  import QuestionDetailView from "../views/QuestionDetailView.svelte";

  interface Props {
    questionId: string;
  }

  const { questionId }: Props = $props();

  const { app } = getAppContext();
  const runtime = getGameRuntime();

  // The page is made again for another question (the route keys it).
  // svelte-ignore state_referenced_locally
  const controller = new QuestionDetailController({
    game: runtime.controller,
    maps: app.maps,
    api: app.http.api,
    photos: runtime.photos,
    reminder: runtime.reminder,
    questionId,
    location: browserLocation({
      geolocation: typeof navigator === "undefined"
        ? undefined
        : navigator.geolocation,
      serverNow: () => app.http.serverClock.now(),
      localNow: () => systemLocalClock.wall(),
    }),
  });

  let snapshot = $state.raw<DetailSnapshot>(controller.snapshot());

  onMount(() => {
    const off = controller.onChange(() => {
      snapshot = controller.snapshot();
    });
    controller.start();
    return () => {
      off();
      controller.stop();
    };
  });

  function openQuestion(id: string): void {
    // The replacement opens from the same tab as the question it replaces.
    void goto(questionPath(page.params, id, originOf(page.url.searchParams)));
  }
</script>

{#if snapshot.kind === "loading"}
  <GameStateFrame state="loading" />
{:else if snapshot.kind === "missing"}
  <ErrorFrame
    title={ref("error.web.notFound.title")}
    body={ref("error.web.notFound.body")}
    exitLabel={ref("common.action.goToGames")}
    onExit={() => void goto("/")}
  />
{:else}
  <QuestionDetailView
    detail={snapshot.view}
    onSend={(answer, flags) => void controller.send(answer, flags)}
    onCannotAnswer={() => void controller.cannotAnswer()}
    onRefreshLocation={() => controller.refreshLocation()}
    onRetryDelivery={() => controller.retryDelivery()}
    onPlayCard={(card) => void controller.playCard(card)}
    onPickPhoto={(file) => void controller.pickPhoto(file)}
    onConfirmPhoto={(confirmed) => controller.confirmPhoto(confirmed)}
    onSendPhoto={() => void controller.sendPhoto()}
    onEditPhoto={() => controller.editPhoto()}
    redact={{
      onTool: (tool) => controller.redact({ kind: "tool", tool }),
      onMark: (mark) => controller.redact({ kind: "mark", mark }),
      onUndo: () => controller.redact({ kind: "undo" }),
      onReset: () => controller.redact({ kind: "reset" }),
      onDismissReminder: () => controller.redact({ kind: "dismiss" }),
      onSend: () => void controller.sendRedacted({ asIs: false }),
      onSkip: () => void controller.sendRedacted({ asIs: true }),
      onCancel: () => controller.cancelRedact(),
    }}
    onRoll=
{(roll) => void controller.sendRoll(roll)}
    onRadius={(value) => controller.setRadius(value)}
    onSendRadius={() => void controller.sendRadius()}
    onReplacement={openQuestion}
  />
{/if}
