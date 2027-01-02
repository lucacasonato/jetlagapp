<!--
  The expansion's part of the Game tab (controller, 03 §5.8, §5.9): the Time
  Traps of the run, for both sides, and for the hider the secrets of the
  expansion curses with the way to predict the next question. Seekers get no
  secrets: their state has none.
-->
<script lang="ts">
  import { getMessagesContext } from "@jetlag/ui";
  import { deriveSecrets } from "./controllers/expansion-model.ts";
  import { deriveTraps, trapStatusOf } from "./controllers/trap-model.ts";
  import { getGameRuntime } from "./game-runtime.ts";
  import { questionChoices } from "./question-choices.ts";
  import PredictSheet from "../views/PredictSheet.svelte";
  import SecretsPanel from "../views/SecretsPanel.svelte";
  import TrapsPanel from "../views/TrapsPanel.svelte";
  import type { SecretsView } from "../views/types.ts";

  const runtime = getGameRuntime();
  const { controller, desk } = runtime;
  const messages = getMessagesContext();

  const ready = $derived(
    runtime.snapshot.kind === "ready" ? runtime.snapshot : undefined,
  );

  // The Time Traps, with the value each has now: it grows with the hider clock.
  const traps = $derived.by(() => {
    if (ready === undefined || ready.ended) return undefined;
    const names = ready.stations.kind === "ready" ? ready.stations.list : [];
    return deriveTraps(
      ready.state,
      runtime.now,
      (id) => names.find((s) => s.id === id)?.name,
    );
  });

  const secrets = $derived(
    ready === undefined || ready.ended || ready.model.role !== "hider"
      ? undefined
      : deriveSecrets(ready.state),
  );
  const any = $derived(
    secrets !== undefined &&
      secrets.predictions.length + secrets.gilded.length +
            secrets.tricksters.length > 0,
  );
  // Only worked out while a curse needs the list: the catalog is long.
  const choices = $derived(
    ready === undefined || !any
      ? []
      : questionChoices(ready.facts.settings.size, (r) => messages.resolve(r)),
  );
  const view = $derived<SecretsView | undefined>(
    secrets === undefined ? undefined : {
      predictions: secrets.predictions.map((p) => ({
        ...p,
        predicted: choices.find((c) => c.value === p.predicted)?.label,
      })),
      gilded: secrets.gilded.map((g) => ({
        ...g,
        secret: choices.find((c) => c.value === g.secret)?.label,
      })),
      tricksters: secrets.tricksters,
    },
  );

  let predicting = $state<string | undefined>(undefined);
  const status = $derived(
    predicting === undefined ? undefined : runtime.statusOf(predicting),
  );
  const current = $derived(
    secrets?.predictions.find((p) => p.curseId === predicting)?.predicted,
  );

  async function lock(catalogId: string): Promise<void> {
    const curseId = predicting;
    if (curseId === undefined) return;
    await desk.predict(curseId, catalogId);
    if (runtime.statusOf(curseId).refused === undefined) predicting = undefined;
  }
</script>

{#if ready !== undefined && traps !== undefined && traps.traps.length > 0}
  <TrapsPanel
    traps={traps.traps}
    viewer={ready.model.role}
    status={trapStatusOf(ready.records)}
    onTrigger={(id) => void controller.triggerTrap(id)}
  />
{/if}

{#if view !== undefined && any}
  <SecretsPanel secrets={view} onPredict={(id) => (predicting = id)} />
  <PredictSheet
    open={predicting !== undefined}
    options={choices}
    {current}
    sending={status?.pending.includes("PredictQuestion") ?? false}
    failure={status?.refused}
    onLock={(id) => void lock(id)}
    onCancel={() => (predicting = undefined)}
  />
{/if}
