<!--
  The Maps tab (controller, 03 §2.3 M1): reads the author's maps, gates New
  map on the base game, deletes or archives a map and opens what is pressed.
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { userText } from "@jetlag/ui";
  import { onMount } from "svelte";
  import MapsHomeView from "../views/MapsHomeView.svelte";
  import { getAppContext } from "./context.ts";
  import { createGateOf } from "./controllers/games-home.ts";
  import { mapPath, MapsListController, type MapsListModel } from "./controllers/maps.ts";
  import { unlockPath } from "./controllers/unlock.ts";
  import Screen from "./Screen.svelte";

  const { app } = getAppContext();
  const controller = new MapsListController({ api: app.http.api, navigate: (path) => void goto(path) });
  let model = $state.raw<MapsListModel>(controller.model);
  let gate = $state(createGateOf(app.unlocks.state()));

  onMount(() => {
    const stop = controller.subscribe(() => (model = controller.model));
    void controller.load();
    void app.unlocks.refresh().then(
      () => (gate = createGateOf(app.unlocks.state())),
      () => {},
    );
    return stop;
  });

  const rows = $derived(
    model.kind !== "ready" ? [] : model.maps.map((m) => ({
      id: m.id,
      title: userText(m.title),
      subtitle: m.latestVersion === null
        ? { key: "maps.home.row.draft", params: { at: m.updatedAt } }
        : { key: "maps.home.row.version", params: { number: m.latestVersion.number, at: m.updatedAt } },
      published: m.latestVersion !== null,
    })),
  );
</script>

<Screen id="maps">
  <MapsHomeView
    status={model.kind}
    maps={rows}
    create={gate}
    creating={model.kind === "ready" && model.creating}
    createFailed={model.kind === "ready" ? model.createFailed : undefined}
    notice={model.kind === "ready" ? model.notice : undefined}
    removeFailed={model.kind === "ready" ? model.removeFailed : undefined}
    removing={model.kind === "ready" && model.removing !== undefined}
    onOpen={(id) => void goto(mapPath(id))}
    onCreate={(title) => void controller.create(title)}
    onRemove={(id) => void controller.remove(id)}
    onDismiss={() => controller.dismiss()}
    onUnlock={() => void goto(unlockPath("base", "/maps"))}
    onRetry={() => void controller.load()}
  />
</Screen>
