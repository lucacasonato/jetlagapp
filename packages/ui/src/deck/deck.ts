// View types of the deck builder (03 §4.2 step 3, 01 §5.6). The room-creation
// controller builds them from the card catalog, the room's sets and the map's
// facts; the components only draw them and report what the host did.

import type { TextContent } from "../msg.ts";

/** The three shares of the deck that the rules recommend a ratio for. */
export type DeckBucket = "timeBonus" | "powerup" | "curse";

export interface DeckBucketModel {
  readonly id: DeckBucket;
  readonly label: TextContent;
  /** Cards of this bucket in the deck. */
  readonly count: number;
  /** Share of the deck, rounded to a whole percent. */
  readonly percent: number;
  /** The recommended share, in whole percent. */
  readonly target: number;
}

/** One reason to look at a card again. */
export interface DeckAdviceModel {
  readonly id: string;
  readonly text: TextContent;
  /**
   * `map`: the pinned map says the card has no use here. `ok`: the map has
   * what the card needs. `static`: from the card itself, whatever the map is.
   */
  readonly source: "map" | "ok" | "static";
}

export interface DeckCardModel {
  /** The card definition's id. */
  readonly id: string;
  /** The accessible name. */
  readonly name: TextContent;
  /** What is drawn, when it is shorter than the name. */
  readonly label?: TextContent | undefined;
  readonly expansion: boolean;
  /** Copies in the deck: 0 is out. */
  readonly count: number;
  /** The most copies the card has. */
  readonly max: number;
  readonly advice: readonly DeckAdviceModel[];
}

export interface DeckGroupModel {
  readonly id: DeckBucket;
  readonly title: TextContent;
  /** What to read the group's cards by, if they need it. */
  readonly note: TextContent | undefined;
  /** Copies of the group's cards in the deck. */
  readonly inDeck: number;
  readonly cards: readonly DeckCardModel[];
}

export interface DeckPresetModel {
  readonly id: string;
  readonly label: TextContent;
  readonly description: TextContent;
}

export interface DeckFilterModel {
  readonly id: string;
  readonly label: TextContent;
  readonly active: boolean;
}

export interface DeckBuilderModel {
  /** Cards in the deck. */
  readonly total: number;
  /** The host changed something from the preset. */
  readonly customised: boolean;
  readonly buckets: readonly DeckBucketModel[];
  /** The presets on offer, and the one in force. Empty: none to choose. */
  readonly presets: readonly DeckPresetModel[];
  readonly preset: string | undefined;
  readonly filters: readonly DeckFilterModel[];
  /** With a filter on: how many card types match, and how many are in. */
  readonly match:
    | {
      readonly shown: number;
      /** Of those, how many have a copy in the deck, and how many all of theirs. */
      readonly inDeck: number;
      readonly full: number;
    }
    | undefined;
  readonly groups: readonly DeckGroupModel[];
  /** What the map took out, said once. */
  readonly mapNote: TextContent | undefined;
  /** The deck cannot be used as it is. */
  readonly problem: TextContent | undefined;
}

export interface DeckBuilderActions {
  /** Sets the copies of one card. */
  onCount(id: string, count: number): void;
  onPreset(id: string): void;
  onFilter(id: string): void;
  /** Takes every card the filters show out of the deck. */
  onFilterRemove(): void;
  /** Puts every card the filters show back in. */
  onFilterRestore(): void;
  /** Goes back to the standard deck, undoing every change. */
  onReset(): void;
  onDone(): void;
}
