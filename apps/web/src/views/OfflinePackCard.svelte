<!--
  The offline map of the room (03 §4.5): the state of this device's copy.
  The web cannot download a pack yet (CLI-05), so on the web the card says
  where things stand and that a browser may delete what it stores. A view.
-->
<script lang="ts">
  import {
    Banner,
    Card,
    getMessagesContext,
    Heading,
    ProgressBar,
    Stack,
    Tag,
    Text,
  } from "@jetlag/ui";
  import type { PackView } from "./lobby.ts";

  interface Props {
    pack: PackView;
  }

  const { pack }: Props = $props();

  const messages = getMessagesContext();

  const TAGS = {
    none: "lobby.pack.tag.none",
    downloading: "lobby.pack.tag.downloading",
    ready: "lobby.pack.tag.ready",
  } as const;
  const BODIES = {
    none: "lobby.pack.none",
    downloading: "lobby.pack.downloading",
    ready: "lobby.pack.ready",
  } as const;
</script>

<section class="pack" data-testid="offline-pack" data-state={pack.state}>
  <Card variant="outlined">
    <Stack gap="300">
      <div class="head">
        <Heading msg={{ key: "lobby.pack.heading" }} level={2} />
        <Tag
          label={{ key: TAGS[pack.state] }}
          tone={pack.state === "ready" ? "success" : "neutral"}
        />
      </div>
      <Text
        msg={{
          key: "lobby.room.mapValue",
          params: { name: messages.resolve(pack.mapName), version: pack.version },
        }}
        role="callout"
        tone="secondary"
        as="p"
      />
      {#if pack.state === "downloading"}
        <ProgressBar
          label={{ key: "lobby.pack.downloading" }}
          {...pack.progress === undefined ? {} : { value: pack.progress }}
          max={1}
        />
      {:else}
        <Text msg={{ key: BODIES[pack.state] }} role="body" as="p" />
      {/if}
      {#if pack.webLimited && pack.state !== "ready"}
        <Banner tone="warning" title={{ key: "lobby.pack.webLimited" }} />
      {/if}
    </Stack>
  </Card>
</section>

<style>
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--wp-space-200);
  }
</style>
