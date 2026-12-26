<!--
  The unlock flow of one product (controller; 03 §3.3). The route pages
  `/unlock` and `/unlock/expansion` render this with the product. It builds
  the controller from the app's API client, follows its model and hands the
  view the callbacks.
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { onMount } from "svelte";
  import { getAppContext } from "./context.ts";
  import { takeReturn } from "./controllers/return-to.ts";
  import { storageOrUndefined } from "./controllers/identity.ts";
  import { nextOf, UnlockController } from "./controllers/unlock.ts";
  import { watchWide } from "./controllers/viewport.ts";
  import Screen from "./Screen.svelte";
  import UnlockView from "../views/unlock/UnlockView.svelte";
  import type { UnlockProduct } from "../views/unlock/types.ts";

  interface Props {
    product: UnlockProduct;
    id: "unlock" | "unlockExpansion";
  }

  const { product, id }: Props = $props();

  const { app } = getAppContext();

  // Where "Continue" goes: the address says, else the route kept for after
  // sign-in (an invite, a deep link), else the home screen.
  const next = nextOf(page.url.searchParams.get("next"));

  // svelte-ignore state_referenced_locally
  const controller = new UnlockController({
    api: app.http.api,
    navigate: (path) => void goto(path),
    product,
    locale: app.locale,
    now: () => app.http.serverClock.now(),
    schedule: (run, delay) => {
      const timer = setTimeout(run, Math.max(0, delay.total("milliseconds")));
      return () => clearTimeout(timer);
    },
    next: () =>
      next ?? takeReturn(
        Temporal.Now.instant(),
        storageOrUndefined("sessionStorage"),
      ),
  });

  let model = $state(controller.model);
  let wide = $state(false);
  let host = $state<HTMLElement>();

  onMount(() => {
    const stop = controller.subscribe(() => {
      model = controller.model;
    });
    const stopWatching = host === undefined
      ? () => {}
      : watchWide(host, (value) => (wide = value));
    void controller.start();
    return () => {
      stopWatching();
      stop();
      controller.dispose();
    };
  });
</script>

<Screen {id}>
  <div class="host" bind:this={host}>
    <UnlockView {model} actions={controller.actions} {wide} />
  </div>
</Screen>

<style>
  .host {
    display: flex;
    flex-direction: column;
    inline-size: 100%;
    min-block-size: 100%;
  }
</style>
