<!--
  A map's page (controller, 03 §2.3 M2): reads the map and its versions, and
  turns the view's presses into deprecating a version, changing who can see
  the map, deleting or archiving it (then it goes back to the Maps tab), or going
  to the editor, a new room or a version's Map rules.
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { ErrorState, Skeleton, userText } from "@jetlag/ui";
  import { onMount } from "svelte";
  import MapDetailView from "../views/MapDetailView.svelte";
  import { getAppContext } from "./context.ts";
  import { editorPath, MapDetailController, type MapDetailModel, mapPath } from "./controllers/maps.ts";
  import Screen from "./Screen.svelte";

  const { mapId }: { mapId: string } = $props();
  const { app } = getAppContext();
  // svelte-ignore state_referenced_locally
  const controller = new MapDetailController({ api: app.http.api, mapId });
  let model = $state.raw<MapDetailModel>(controller.model);

  onMount(() => {
    const stop = controller.subscribe(() => {
      model = controller.model;
      if (model.kind === "removed") void goto("/maps", { replaceState: true });
    });
    void controller.load();
    return stop;
  });

  const versions = $derived(
    model.kind !== "ready" ? [] : model.versions.map((v) => ({
      id: v.id,
      number: v.number,
      lifecycle: v.lifecycle === "preview" ? ("superseded" as const) : v.lifecycle,
      publishedAt: v.publishedAt ?? undefined,
      changelog: v.changelog,
      stationCount: v.stats.stationCount,
      areaM2: v.stats.areaM2,
    })),
  );
</script>

<Screen id="mapDetail" title={model.kind === "ready" ? userText(model.map.title) : undefined}>
  {#if model.kind === "ready"}
    <MapDetailView
      title={model.map.title}
      description={model.map.description ?? ""}
      owner={model.map.mine}
      visibility={model.map.visibility}
      {versions}
      busy={model.busy}
      problem={model.problem}
      removing={model.removing}
      onEdit={() => void goto(editorPath(mapId))}
      onCreateRoom={() => void goto(`/rooms/new?mapId=${encodeURIComponent(mapId)}`)}
      onRules={(n) => void goto(`${mapPath(mapId)}/versions/${n}/rules`)}
      onDeprecate={(id) => void controller.deprecate(id)}
      onVisibility={(v) => void controller.setVisibility(v)}
      onRemove={() => void controller.remove()}
    />
  {:else if model.kind === "loading"}
    <div class="wait"><Skeleton shape="card" /></div>
  {:else}
    <div class="wait">
      <ErrorState
        title={{ key: model.kind === "notFound" ? "maps.editor.notFound.title" : "maps.detail.failed.title" }}
        body={{ key: model.kind === "notFound" ? "maps.editor.notFound.body" : "maps.detail.failed.body" }}
        onRetry={model.kind === "failed" ? () => void controller.load() : undefined}
      />
    </div>
  {/if}
</Screen>

<style>
  .wait {
    padding: var(--wp-space-400);
  }
</style>
