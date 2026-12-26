import type { SizeName } from "../game/game.ts";
import type { TextContent } from "../msg.ts";

// What RulesSnippet shows: the blocks of a rule article, as the content
// loader returns them (03 §2.4). Texts are message references, so size- and
// unit-dependent values are bound before they get here (01 §0.6).

/** A table cell: a game size marker or a text. */
export type RulesCell =
  | { readonly type: "size"; readonly size: SizeName }
  | { readonly type: "text"; readonly text: TextContent };

export type RulesBlock =
  | { readonly type: "heading"; readonly text: TextContent }
  | { readonly type: "p"; readonly text: TextContent }
  | {
    readonly type: "list";
    readonly ordered?: boolean | undefined;
    readonly items: readonly TextContent[];
  }
  | {
    readonly type: "table";
    /** Column headings. Without them the first column heads each row. */
    readonly head?: readonly TextContent[] | undefined;
    readonly rows: readonly (readonly RulesCell[])[];
  }
  /** A diagram. `src` is the picture's address. */
  | {
    readonly type: "image";
    readonly src: string;
    readonly alt: TextContent;
  }
  | { readonly type: "quote"; readonly items: readonly TextContent[] }
  /** A note about how the app differs from the printed rule. */
  | { readonly type: "banner"; readonly text: TextContent };
