<!--
  What only the hider knows or decides about the expansion curses (03 §5.9):
  the Soothsayer's prediction for the next question, the question of the
  Gilded Inquiry, and what is left of the Trickster's allowance. Seekers never
  get this panel. A view: props in, callbacks out (V2-17).
-->
<script lang="ts">
  import { Button, Heading, Stack, Tag, Text, userText } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
  import type { SecretsView } from "./types.ts";

  interface Props {
    secrets: SecretsView;
    onPredict: (curseId: string) => void;
  }

  const { secrets, onPredict }: Props = $props();
</script>

<div data-testid="secrets-panel">
  <Stack gap="200">
    <Heading msg={ref("game.secrets.title")} level={2} />
    <Text msg={ref("game.secrets.hint")} role="callout" tone="secondary" />

    {#each secrets.predictions as prediction (prediction.curseId)}
      <section class="card" data-testid="secret-prediction">
        <Text msg={ref("card.x_curse_soothsayer.name")} role="bodyStrong" />
        {#if prediction.predicted === undefined}
          <Text msg={ref("game.secrets.prediction.none")} role="body" tone="secondary" />
        {:else}
          <Text msg={ref("game.secrets.prediction.set")} role="footnote" tone="secondary" />
          <span data-testid="prediction-text"><Text msg={userText(prediction.predicted)} role="body" /></span>
        {/if}
        <Text
          msg={ref("game.secrets.prediction.record", { hits: prediction.hits, misses: prediction.misses })}
          role="footnote"
          tone="secondary"
          numeric
        />
        <Button
          label={ref(prediction.predicted === undefined ? "game.secrets.prediction.predict" : "game.secrets.prediction.change")}
          variant="secondary"
          fullWidth
          onPress={() => onPredict(prediction.curseId)}
        />
      </section>
    {/each}

    {#each secrets.gilded as gilded (gilded.curseId)}
      <section class="card" data-testid="secret-gilded">
        <Text msg={ref("card.x_curse_gilded_inquiry.name")} role="bodyStrong" />
        {#if gilded.secret !== undefined}
          <span data-testid="gilded-text"><Text msg={userText(gilded.secret)} role="body" /></span>
        {/if}
        <Tag
          label={ref(gilded.triggered ? "game.secrets.gilded.triggered" : "game.secrets.gilded.waiting")}
          tone={gilded.triggered ? "success" : "info"}
        />
      </section>
    {/each}

    {#each secrets.tricksters as trickster (trickster.curseId)}
      <section class="card" data-testid="secret-trickster">
        <Text msg={ref("card.x_curse_trickster.name")} role="bodyStrong" />
        <Text
          msg={ref(trickster.used ? "game.secrets.trickster.used" : "game.secrets.trickster.open", { count: trickster.remaining })}
          role="body"
          tone="secondary"
        />
      </section>
    {/each}
  </Stack>
</div>

<style>
  .card {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    padding: var(--wp-space-300) var(--wp-space-400);
    border-radius: var(--wp-radius-lg);
    background: var(--wp-sys-surface-raised);
  }
</style>
