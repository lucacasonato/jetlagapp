<!--
  The root of a running app (controller): the providers of the design system,
  the clients' state as props for the banner and the clock, and the router
  wiring for browser back. Everything below it reads the app from context.
-->
<script lang="ts">
  import { afterNavigate, beforeNavigate, goto } from "$app/navigation";
  import {
    Announcer,
    ClockProvider,
    ConnectionStatusBanner,
    handleBack,
    ThemeProvider,
    UiMessagesProvider,
  } from "@jetlag/ui";
  import { onMount, type Snippet } from "svelte";
  import type { App } from "./controllers/app.ts";
  import { RouterBack } from "./controllers/router-back.ts";
  import { bannerState } from "./controllers/banner.ts";
  import { setAppContext } from "./context.ts";
  import { catalog } from "./messages.ts";

  interface Props {
    app: App;
    children: Snippet;
  }

  const { app, children }: Props = $props();

  // svelte-ignore state_referenced_locally
  let sync = $state(app.connectivity.state());
  // svelte-ignore state_referenced_locally
  let offset = $state(app.http.serverClock.offset());
  const back = new RouterBack({
    back: () => history.back(),
    replace: (path) => void goto(path, { replaceState: true }),
    handleBack,
  });
  // svelte-ignore state_referenced_locally
  setAppContext({ app, back });

  beforeNavigate((navigation) => back.beforeNavigate(navigation));
  afterNavigate((navigation) => back.afterNavigate(navigation));

  onMount(() => {
    const stops = [
      app.connectivity.onChange((next) => (sync = next)),
      app.http.serverClock.onChange(() => {
        offset = app.http.serverClock.offset();
      }),
    ];
    // The offset the time components add to the device clock. A failure leaves
    // it at zero, and the connection state shows why.
    void app.http.syncClock().catch(() => {});
    return () => stops.forEach((stop) => stop());
  });

  const online = $derived(bannerState(sync) === "online");
</script>

<ThemeProvider look={app.look} locale={app.locale} fill>
  <UiMessagesProvider {catalog}>
    <Announcer>
      <ClockProvider {offset} {online}>
        <ConnectionStatusBanner
          state={bannerState(sync)}
          retryAt={sync.kind === "server_unavailable"
            ? sync.expectedBack
            : undefined}
        />
        <div class="screen">
          {@render children()}
        </div>
      </ClockProvider>
    </Announcer>
  </UiMessagesProvider>
</ThemeProvider>

<style>
  .screen {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-block-size: 0;
  }
</style>
