<!--
  "Discard this card?" (03 §5.7): any card can be discarded, and the choice is
  confirmed because the card does not come back. A view (V2-17). The dialog
  stays mounted and follows `name`, so it can leave the way it came.
-->
<script lang="ts">
  import { Dialog, getMessagesContext, type TextContent } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";

  interface Props {
    /** The card's name, as the catalog gives it. Without it the dialog is closed. */
    name: TextContent | undefined;
    onConfirm: () => void;
    onCancel: () => void;
  }

  const { name, onConfirm, onCancel }: Props = $props();

  const messages = getMessagesContext();
  let last = $state<TextContent | undefined>(undefined);
  $effect.pre(() => {
    if (name !== undefined) last = name;
  });
  // The dialog is bound to a state of its own, so that it can close itself and
  // open again for the next card.
  let open = $state(false);
  $effect.pre(() => {
    open = name !== undefined;
  });
  const title = $derived(
    ref("game.hand.discard.title", {
      name: last === undefined ? "" : messages.resolve(last),
    }),
  );
</script>

<!-- No wrapper element: a sibling of the screen would hide it (StackHost). -->
<Dialog
    bind:open
    destructive
    {title}
    body={ref("game.hand.discard.body")}
    actions={[
      {
        label: ref("game.hand.discard.keep"),
        cancel: true,
        onPress: onCancel,
      },
      {
        label: ref("game.hand.discard.confirm"),
        variant: "destructive",
        onPress: onConfirm,
      },
    ]}
    onDismiss={onCancel}
/>
