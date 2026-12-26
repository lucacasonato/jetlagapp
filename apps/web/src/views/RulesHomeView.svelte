<!--
  The Rules tab (03 §2.4, R1): the chapters of the rulebook as rows of a
  grouped list. Chapters the player has not unlocked are listed with a lock,
  so they can see what the rulebook holds. A view: props in, callbacks out.
-->
<script lang="ts">
  import { Banner, List, ListItem, ListSection, Tag } from "@jetlag/ui";
  import type { ChapterRow } from "./rules.ts";

  interface Props {
    chapters: readonly ChapterRow[];
    /** Some chapter needs the base game and the player does not have it. */
    showUnlock: boolean;
    onOpen: (id: string) => void;
    onUnlock: () => void;
  }

  const { chapters, showUnlock, onOpen, onUnlock }: Props = $props();
</script>

<div class="rules" data-testid="rules-home">
  <div class="page">
    {#if showUnlock}
      <Banner
        tone="info"
        title={{ key: "rules.home.lockedBanner" }}
        body={{ key: "rules.home.lockedBannerBody" }}
        actions={[{
          label: { key: "rules.home.unlock" },
          onPress: onUnlock,
          variant: "secondary",
        }]}
      />
    {/if}

    <List label={{ key: "rules.home.chapters" }}>
      <ListSection>
        {#each chapters as chapter (chapter.id)}
          <ListItem
            title={chapter.title}
            subtitle={{ key: "rules.home.articleCount", params: { count: chapter.articleCount } }}
            chevron
            onPress={() => onOpen(chapter.id)}
          >
            {#snippet trailing()}
              {#if chapter.locked === "base"}
                <Tag label={{ key: "rules.home.lockedTag" }} icon="ui.lock" />
              {:else if chapter.locked === "exp1"}
                <Tag label={{ key: "rules.home.expansionTag" }} icon="ui.lock" />
              {/if}
            {/snippet}
          </ListItem>
        {/each}
      </ListSection>
    </List>
  </div>
</div>

<style>
  .rules {
    container-type: inline-size;
    box-sizing: border-box;
    inline-size: 100%;
    min-block-size: 100%;
  }

  .page {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-400);
    box-sizing: border-box;
    inline-size: 100%;
    max-inline-size: 45rem;
    margin-inline: auto;
    padding: var(--wp-space-400);
  }

  @container (min-width: 56rem) {
    .page {
      padding: var(--wp-space-600);
    }
  }
</style>
