<!--
  A rulebook chapter (03 §2.4, R2): its articles, with the values for the unit
  system and game size the reader picks. Outside a game both are the
  reader's to choose (the units start from their account); inside a game they
  are the game's. A chapter the reader has not unlocked shows its titles and
  the way to unlock. A view: props in, callbacks out.

  From a wide window the contents list stays beside the text, so the page is
  not a narrow strip with empty sides.
-->
<script lang="ts">
  import {
    Button,
    Disclosure,
    EmptyState,
    Heading,
    List,
    ListItem,
    Menu,
    type MenuEntry,
    RulesSnippet,
    Skeleton,
    Stack,
  } from "@jetlag/ui";
  import type { ArticleRow, Need, RuleSize, RuleUnits } from "./rules.ts";

  interface Props {
    articles: readonly ArticleRow[];
    /** Set when the reader may not read the chapter yet. */
    locked?: Need | undefined;
    /**
     * Set while it is not known whether the reader may read it: `loading`
     * draws a placeholder, `offline` says to connect. Neither draws a lock or
     * the text.
     */
    waiting?: "loading" | "offline" | undefined;
    onRetry?: (() => void) | undefined;
    units: RuleUnits;
    size: RuleSize;
    onUnits: (value: RuleUnits) => void;
    onSize: (value: RuleSize) => void;
    onUnlock: (need: Need) => void;
  }

  const { articles, locked, waiting, onRetry, units, size, onUnits, onSize, onUnlock }: Props = $props();

  const SIZE_LABELS: Record<RuleSize, string> = {
    all: "rules.chapter.allSizes",
    S: "game.size.short.small",
    M: "game.size.short.medium",
    L: "game.size.short.large",
  };

  // The reading options are one menu: the units and the game size.
  let optionsOpen = $state(false);
  let optionsButton = $state<HTMLButtonElement | undefined>();

  const menuItems = $derived<MenuEntry[]>([
    {
      kind: "group",
      label: { key: "rules.chapter.unitsLabel" },
      items: (["metric", "imperial"] as const).map((value) => ({
        id: `units:${value}`,
        label: { key: `lobby.room.units.${value}` },
        checked: units === value,
      })),
    },
    {
      kind: "group",
      label: { key: "rules.chapter.sizeLabel" },
      items: (["all", "S", "M", "L"] as const).map((value) => ({
        id: `size:${value}`,
        label: { key: SIZE_LABELS[value] },
        checked: size === value,
      })),
    },
  ]);

  function choose(id: string): void {
    const [kind, value] = id.split(":");
    if (kind === "units") onUnits(value as RuleUnits);
    else onSize(value as RuleSize);
  }

  const anchor = (id: string) => `rule-${id}`;

  function jump(id: string): void {
    document.getElementById(anchor(id))?.scrollIntoView({ block: "start" });
  }
</script>

{#snippet contents()}
  <List label={{ key: "rules.chapter.contents" }}>
    {#each articles as article (article.id)}
      <ListItem
        title={article.title}
        onPress={locked === undefined ? () => jump(article.id) : undefined}
        chevron={false}
      />
    {/each}
  </List>
{/snippet}

<div class="chapter" data-testid="rule-chapter-page" data-locked={locked !== undefined || undefined}>
  <div class="page">
    {#if waiting === undefined}
    <div class="toc" data-testid="rule-contents">
      <div class="wide-only">
        <Stack gap="200">
          <Heading msg={{ key: "rules.chapter.contents" }} level={2} />
          {@render contents()}
        </Stack>
      </div>
      <div class="narrow-only">
        <Disclosure expanded={locked !== undefined} title={{ key: "rules.chapter.contents" }} level={2}>
          {@render contents()}
        </Disclosure>
      </div>
    </div>
    {/if}

    <div class="main">
      {#if waiting === "loading"}
        <div data-testid="rule-loading">
          <Skeleton shape="text" lines={6} label={{ key: "common.state.loading" }} />
        </div>
      {:else if waiting === "offline"}
        <div data-testid="rule-offline">
          <EmptyState
            title={{ key: "rules.chapter.offlineTitle" }}
            body={{ key: "rules.chapter.offlineBody" }}
            action={onRetry === undefined ? undefined : { label: { key: "common.action.retry" }, onPress: onRetry, variant: "secondary" }}
          />
        </div>
      {:else if locked !== undefined}
        <div data-testid="rule-locked">
          <EmptyState
            variant="locked"
            title={{ key: locked === "exp1" ? "rules.chapter.lockedExpansionTitle" : "rules.chapter.lockedTitle" }}
            body={{ key: "rules.chapter.lockedBody" }}
            action={{
              label: { key: locked === "exp1" ? "rules.chapter.unlockExpansion" : "rules.chapter.unlock" },
              onPress: () => onUnlock(locked),
              variant: "primary",
            }}
          />
        </div>
      {:else}
        <div class="controls" data-testid="rule-controls">
          <Button
            label={{
              key: "rules.chapter.options",
              params: { units: { key: `lobby.room.units.${units}` }, size: { key: SIZE_LABELS[size] } },
            }}
            variant="tertiary"
            icon="ui.sliders"
            bind:element={optionsButton}
            onPress={() => (optionsOpen = !optionsOpen)}
          />
          <Menu
            bind:open={optionsOpen}
            anchor={optionsButton}
            label={{ key: "rules.chapter.optionsLabel" }}
            items={menuItems}
            placement="bottom-start"
            onSelect={choose}
          />
        </div>

        <div class="articles">
          {#each articles as article (article.id)}
            <section id={anchor(article.id)} class="article" data-testid="rule-article" data-article={article.id}>
              <RulesSnippet title={article.title} blocks={article.blocks} {units} level={2} />
            </section>
          {/each}
        </div>
      {/if}
    </div>
  </div>
</div>

<style>
  .chapter {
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
    max-inline-size: 72rem;
    margin-inline: auto;
    padding: var(--wp-space-400);
  }

  .main {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-500);
    min-inline-size: 0;
  }

  .controls {
    display: flex;
    justify-content: flex-start;
    margin-block-start: calc(var(--wp-space-200) * -1);
    margin-inline-start: calc(var(--wp-space-300) * -1);
  }

  /* The rows bring their own inset: the panel adds none. */
  .narrow-only :global(.panel) > :global(.content) {
    padding-inline: 0;
  }

  /* The contents are one grouped row that opens, not text on the page. */
  .narrow-only {
    overflow: hidden;
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-surface-raised);
  }

  .articles {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-600);
    max-inline-size: 44rem;
  }

  .article {
    scroll-margin-block-start: var(--wp-space-400);
  }

  .wide-only {
    display: none;
  }

  /* A locked chapter says so first and lists its titles under that. */
  .chapter[data-locked] .toc {
    order: 1;
  }

  @container (min-width: 56rem) {
    .chapter[data-locked] .toc {
      order: 0;
    }

    .page {
      display: grid;
      grid-template-columns: 16rem minmax(0, 1fr);
      align-items: start;
      gap: var(--wp-space-600);
      padding: var(--wp-space-600);
    }

    .toc {
      position: sticky;
      inset-block-start: var(--wp-space-600);
    }

    .wide-only {
      display: block;
    }

    .narrow-only {
      display: none;
    }
  }
</style>
