<!--
  Where the asker's own position stands (03 §2.9.3 "Ask location quality"):
  searching, within so many metres, or not available, with a way to try
  again. A view (V2-17).
-->
<script lang="ts">
  import { Banner, Button, Icon, Spinner, Text } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
  import type { LocationView } from "./questions.ts";

  interface Props {
    location: LocationView;
    onRetry: () => void;
    /** Say nothing while the position is fine. */
    quiet?: boolean;
  }

  const { location, onRetry, quiet = false }: Props = $props();
</script>

<div data-testid="location-note" data-state={location.kind}>
  {#if location.kind === "denied" || location.kind === "unavailable"}
    <Banner
      tone="warning"
      title={ref(
        location.kind === "denied"
          ? "game.questions.location.deniedTitle"
          : "game.questions.location.unavailableTitle",
      )}
      body={ref(
        location.kind === "denied"
          ? "game.questions.location.deniedBody"
          : "game.questions.location.unavailableBody",
      )}
      actions={[{
        label: ref("game.questions.location.retry"),
        onPress: onRetry,
      }]}
    />
  {:else if location.kind === "finding"}
    <div class="row">
      <Spinner size="sm" label={ref("game.questions.location.finding")} />
      <div class="text">
        <Text
          msg={ref("game.questions.location.finding")}
          role="callout"
          tone="secondary"
        />
      </div>
    </div>
  {:else if !quiet || !location.usable}
    <div class="row">
      <Icon name="ui.locationPin" size="sm" />
      <div class="text">
        <Text
          msg={location.usable
          ? ref("game.questions.location.fix", {
            accuracy: { metres: Math.round(location.accuracyM) },
          })
          : ref("game.questions.location.poor", {
            accuracy: { metres: Math.round(location.accuracyM) },
          })}
          role="callout"
          tone={location.usable ? "secondary" : "warning"}
          numeric
        />
      </div>
      <Button
        label={ref("game.questions.location.refresh")}
        variant="tertiary"
        onPress={onRetry}
      />
    </div>
  {/if}
</div>

<style>
  .row {
    display: flex;
    align-items: center;
    gap: var(--wp-space-200);
  }

  .text {
    flex: 1 1 auto;
    min-inline-size: 0;
  }
</style>
