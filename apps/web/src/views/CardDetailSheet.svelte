<!--
  One card in full (03 §5.7, G12): the face at its full size, the rule's
  clarification if the card has one, and what can be done with it. Play or Cast
  is disabled with the reason beside it, and Discard asks first. A view: props
  in, callbacks out (V2-17). The sheet stays mounted and follows `card`.
-->
<script lang="ts">
  import {
    Button,
    type CardPlayability,
    type CardView,
    HiderCard,
    Sheet,
    Stack,
    Text,
    type TextContent,
  } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";

  interface Props {
    /** The card to show. Without it the sheet is closed. */
    card: CardView | undefined;
    playability: CardPlayability | undefined;
    clarification: TextContent | undefined;
    /** A discard is on its way. */
    discarding: boolean;
    onPlay: (cardId: string) => void;
    onDiscard: (cardId: string) => void;
    onClose: () => void;
  }

  const {
    card,
    playability,
    clarification,
    discarding,
    onPlay,
    onDiscard,
    onClose,
  }: Props = $props();

  // What the sheet shows while it closes.
  let last = $state<{
    card: CardView;
    playability: CardPlayability | undefined;
    clarification: TextContent | undefined;
  } | undefined>(undefined);
  $effect.pre(() => {
    if (card !== undefined) last = { card, playability, clarification };
  });
  const shown = $derived(
    card === undefined ? last : { card, playability, clarification },
  );

  let open = $state(false);
  $effect.pre(() => {
    open = card !== undefined;
  });

  const playable = $derived(
    shown !== undefined &&
      (shown.card.kind === "powerup" || shown.card.kind === "curse"),
  );
  const reason = $derived(
    shown?.playability !== undefined && !shown.playability.playable
      ? shown.playability.reason
      : undefined,
  );
</script>

{#if shown !== undefined}
  <Sheet
    bind:open
    title={shown.card.name}
    size="fit"
    onDismiss={onClose}
  >
    <div data-testid="card-detail">
      <Stack gap="400">
        <div class="face">
          <HiderCard card={shown.card} density="full" state="inHand" />
        </div>
        {#if shown.clarification !== undefined}
          <Stack gap="100">
            <Text
              msg={ref("game.hand.detail.clarification")}
              role="label"
              tone="secondary"
            />
            <Text msg={shown.clarification} role="body" />
          </Stack>
        {/if}
        <Stack gap="200">
          {#if playable}
            <Button
              label={ref(
                shown.card.kind === "curse"
                  ? "game.hand.cast"
                  : "game.hand.play",
              )}
              size="lg"
              fullWidth
              disabled={reason !== undefined}
              disabledReason={reason}
              onPress={() => onPlay(shown.card.id)}
            />
          {/if}
          {#if reason !== undefined}
            <Text msg={reason} role="callout" tone="secondary" />
          {/if}
          <Button
            label={ref("game.hand.discard")}
            variant="secondary"
            size="lg"
            fullWidth
            disabled={discarding}
            onPress={() => onDiscard(shown.card.id)}
          />
        </Stack>
      </Stack>
    </div>
  </Sheet>
{/if}

<style>
  .face {
    display: flex;
    justify-content: center;
  }

  .face :global(.card) {
    inline-size: min(100%, 15rem);
  }
</style>
