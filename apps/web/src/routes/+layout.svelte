<script lang="ts">
  import "@jetlag/tokens/fonts.css";
  import "@jetlag/tokens/tokens.css";
  import "../app.css";
  import { ThemeProvider, UiMessagesProvider } from "@jetlag/ui";
  import type { Snippet } from "svelte";
  import type { LayoutData } from "./$types";
  import AppRoot from "#lib/AppRoot.svelte";
  import { catalog, pickLocale } from "#lib/messages.ts";
  import { ref } from "#lib/screens.ts";
  import ErrorFrame from "../views/ErrorFrame.svelte";

  interface Props {
    data: LayoutData;
    children: Snippet;
  }

  const { data, children }: Props = $props();
</script>

{#if data.app !== null}
  <AppRoot app={data.app}>
    {@render children()}
  </AppRoot>
{:else}
  <!-- The app could not start. There are no clients, only the catalog. -->
  <ThemeProvider locale={pickLocale(navigator.languages)} fill>
    <UiMessagesProvider {catalog}>
      <ErrorFrame
        title={ref("error.web.boot.title")}
        body={ref("error.web.boot.body")}
        retryLabel={ref("common.action.reload")}
        onRetry={() => location.reload()}
      />
    </UiMessagesProvider>
  </ThemeProvider>
{/if}
