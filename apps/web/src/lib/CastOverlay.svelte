<!--
  The cast sheet (controller, 03 §2.9.6, G14): it sits over every tab of the
  game shell, because a cost that was started (a Cairn, a Ransom Note) has to
  come back on whichever tab the hider is on. It follows the curse desk's
  sheet and hands the view what it holds. Seekers never get a hand, so for
  them this draws nothing.
-->
<script lang="ts">
  import { questionsForSize } from "@jetlag/rules";
  import { getMessagesContext } from "@jetlag/ui";
  import { getGameRuntime } from "./game-runtime.ts";
  import { refOf } from "./controllers/questions-model.ts";
  import CastSheet from "../views/CastSheet.svelte";
  import type { BanOption } from "../views/cast.ts";
  import { sentenceOf } from "../views/sentence.ts";

  const runtime = getGameRuntime();
  const { desk } = runtime;
  const messages = getMessagesContext();

  const ready = $derived(
    runtime.snapshot.kind === "ready" ? runtime.snapshot : undefined,
  );
  const model = $derived(runtime.castModel);
  const flow = $derived(runtime.cast);

  // A cost that was started and is still running opens its card by itself.
  $effect(() => {
    if (model === undefined) return;
    const inHand = (id: string | undefined) =>
      id !== undefined && model.options.some((o) => o.card.id === id);
    if (!flow.open && inHand(model.casting)) desk.openCast(model.casting, true);
    // A card that left the hand (it was cast) has nothing left to show.
    if (flow.open && flow.chosen !== undefined && !inHand(flow.chosen)) {
      desk.closeCast();
    }
  });

  // The seekers, for the curse that picks one (Passenger Princess).
  const seekers = $derived(
    ready === undefined || !flow.open
      ? []
      : ready.facts.members.filter((m) =>
        m.teamId !== null && m.teamId !== ready.model.run?.hiderTeamId
      ).map((m) => ({ id: m.membershipId, name: m.displayName })),
  );

  // A kept card that is cast the moment it is kept (Empty Mind) opens its
  // sheet by itself, once. If the hider closes it, the Hand tab offers it again.
  let offered = "";
  $effect(() => {
    const id = model?.now;
    if (id === undefined || id === offered || flow.open) return;
    offered = id;
    desk.openCast(id, true);
  });

  const questions = $derived<readonly BanOption[]>(
    ready === undefined || !flow.open
      ? []
      : questionsForSize(ready.facts.settings.size).map((def) => ({
        id: def.id,
        category: def.category,
        text: sentenceOf((r) => messages.resolve(r), refOf(def)),
      })),
  );
</script>

{#if ready !== undefined && model !== undefined}
  <CastSheet
    {flow}
    {model}
    evidence={runtime.castEvidence}
    stations={ready.stations}
    {questions}
    {seekers}
    onSet={(patch) => desk.set(patch)}
    onChoose={(id) => desk.choose(id)}
    onAssert={(id, on) => desk.assert(id, on)}
    onRequest={(source) => desk.pickEvidence(source)}
    onRemove={(id) => desk.uploads.remove("cast", id)}
    onRetry={(id) => desk.uploads.retry("cast", id)}
    onStart={() => void desk.startCost()}
    onCast={() => void desk.cast()}
    onCancel={() => desk.closeCast()}
  />
{/if}
