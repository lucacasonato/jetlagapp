<!--
  What an invite link opens (controller): asks the api what the link is for,
  shows it, and joins the room when the player says so. A member of the room
  goes straight to it.
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { onMount } from "svelte";
  import InviteLanding from "../views/InviteLanding.svelte";
  import type { LandingView } from "../views/join.ts";
  import { getAppContext } from "./context.ts";
  import {
    landingAfterFailedJoin,
    landingOf,
    landingOfError,
  } from "./controllers/join.ts";
  import Screen from "./Screen.svelte";

  interface Props {
    token: string;
  }

  const { token }: Props = $props();

  const { app } = getAppContext();

  let landing = $state.raw<LandingView>({ kind: "loading" });

  function enter(roomId: string): void {
    void goto(`/rooms/${encodeURIComponent(roomId)}`, { replaceState: true });
  }

  async function load(): Promise<void> {
    landing = { kind: "loading" };
    try {
      const preview = await app.http.api.invites.preview({ token });
      if (preview.alreadyMember && preview.roomId !== null) {
        enter(preview.roomId);
        return;
      }
      landing = landingOf(preview);
    } catch (error) {
      landing = landingOfError(error);
    }
  }

  async function join(): Promise<void> {
    const shown = landing;
    if (shown.kind !== "ready" || shown.joining) return;
    landing = { ...shown, joining: true, error: undefined };
    try {
      const room = await app.http.api.invites.accept({ token });
      enter(room.id);
    } catch (error) {
      landing = landingAfterFailedJoin(shown, error);
    }
  }

  onMount(() => void load());
</script>

<Screen id="joinInvite">
  <InviteLanding
    {landing}
    onJoin={() => void join()}
    onNotNow={() => void goto("/")}
    onEnterCode={() => void goto("/join")}
    onRetry={() => void load()}
  />
</Screen>
