<!--
  The hand (04 §5.9.7), in two shapes that cannot be mixed up. For the hider
  it holds the cards: `viewer="hider"`. For everyone else it holds a number:
  `viewer="seeker"` takes `count` and, if the room shows it, `limit`, and has
  no way to take a card, an id or a value. A seeker's projection never has
  those to pass in, and this prop shape makes sure no one adds them here.
-->
<script lang="ts">
  import type { SizeName } from "../game/game.ts";
  import type { CardPlayability, CardView, HandLimit } from "./cards.ts";
  import HiderHand from "./HiderHand.svelte";
  import SeekerHand from "./SeekerHand.svelte";

  interface HiderProps {
    viewer: "hider";
    cards: readonly CardView[];
    limit: HandLimit;
    layout?: "carousel" | "grid" | "list";
    /** A collapsed strip at the bottom of hider screens, or the open hand. */
    display?: "docked" | "expanded";
    showTitle?: boolean;
    size?: SizeName | undefined;
    /** Per card id. A card missing from it is shown as playable if it can be. */
    playability?: Readonly<Record<string, CardPlayability>>;
    /** Sum of the time bonuses for the size. Computed from the cards if absent. */
    bonusTotal?: Temporal.Duration | undefined;
    onPlay?: ((id: string) => void) | undefined;
    onDiscard?: ((id: string) => void) | undefined;
    onDetails?: ((id: string) => void) | undefined;
    onExpand?: (() => void) | undefined;
    onCollapse?: (() => void) | undefined;
  }

  interface SeekerProps {
    viewer: "seeker";
    count: number;
    limit?: HandLimit | undefined;
  }

  type Props = HiderProps | SeekerProps;

  const props: Props = $props();
</script>

{#if props.viewer === "hider"}
  <HiderHand {...props} />
{:else}
  <SeekerHand count={props.count} limit={props.limit} />
{/if}
