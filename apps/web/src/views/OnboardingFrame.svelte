<!--
  The page of an onboarding screen (view): a padded column that stays a
  comfortable width on a desktop and fills a phone. Every screen of the
  sign-in flow sits in one, so their edges line up.
-->
<script lang="ts">
  import type { Snippet } from "svelte";

  interface Props {
    /** The test id of the screen. */
    name: string;
    children: Snippet;
  }

  const { name, children }: Props = $props();
</script>

<div class="page" data-testid={name}>
  <div class="column">
    {@render children()}
  </div>
</div>

<style>
  .page {
    display: flex;
    flex: 1;
    justify-content: center;
    box-sizing: border-box;
    inline-size: 100%;
    padding-block: var(--wp-space-500);
    padding-inline: var(--wp-space-400);
  }

  .column {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-400);
    inline-size: 100%;
    max-inline-size: 28rem;
  }
</style>
