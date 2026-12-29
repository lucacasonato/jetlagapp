<!--
  The Profile screens (03 §2.5). On a phone each page is pushed on the last.
  From a wide window the list of settings stays on the left and the page opens
  beside it, so the width is used and a page is one click from any other.
-->
<script lang="ts">
  import { page } from "$app/state";
  import { onMount, type Snippet } from "svelte";
  import { watchWide } from "#lib/controllers/viewport.ts";
  import { setProfileLayout } from "#lib/profile-layout.ts";
  import ProfileMenu from "#lib/ProfileMenu.svelte";
  import { screenForRoute } from "#lib/screens.ts";
  import type { ProfileSection } from "../../../views/profile.ts";

  interface Props {
    children: Snippet;
  }

  const { children }: Props = $props();

  let host = $state<HTMLElement>();
  let wide = $state(false);
  setProfileLayout({
    get wide() {
      return wide;
    },
  });

  onMount(() => {
    // A list and a page side by side need about this much.
    if (host === undefined) return undefined;
    let first = true;
    return watchWide(host, (next) => {
      // The first answer is before the first paint. A later one comes from
      // inside the observer, so the change waits for the next frame: the new
      // layout must not resize what other observers are watching in the
      // same frame.
      if (first) {
        first = false;
        wide = next;
      } else requestAnimationFrame(() => (wide = next));
    }, 46);
  });

  const SECTIONS: Readonly<Record<string, ProfileSection>> = {
    profile: "account",
    profileAccount: "account",
    profileUnlocks: "unlocks",
    profilePreferences: "preferences",
    profileNotifications: "notifications",
    profileAbout: "about",
    profileAdmin: "admin",
  };
  const selected = $derived(SECTIONS[screenForRoute(page.route.id)?.id ?? ""]);
</script>

<div class="split" bind:this={host} data-profile-wide={wide || undefined}>
  {#if wide}
    <aside class="menu" data-testid="profile-menu">
      <ProfileMenu {selected} />
    </aside>
  {/if}
  <div class="detail">
    {@render children()}
  </div>
</div>

<style>
  .split {
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    inline-size: 100%;
    min-block-size: 100%;
  }

  /* A page of the stack is laid over the whole stack, so the pane that holds
     it must be one with a height of its own: it is the screen's frame. */
  .split[data-profile-wide] {
    display: grid;
    grid-template-columns: 18rem minmax(0, 40rem);
    grid-template-rows: minmax(0, 1fr);
    justify-content: center;
    column-gap: var(--wp-space-800);
    block-size: 100%;
    padding-inline: var(--wp-space-600);
  }

  .menu {
    overflow-y: auto;
    padding-block: var(--wp-space-600);
  }

  .detail {
    min-inline-size: 0;
    min-block-size: 0;
  }

  .split[data-profile-wide] .detail {
    position: relative;
  }
</style>
