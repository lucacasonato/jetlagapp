import type { TextContent } from "../msg.ts";

// What RulesSnippet shows: the blocks of a rule article, as the content
// loader returns them (03 §2.4). Texts are message references, so size- and
// unit-dependent values are bound before they get here (01 §0.6).

export type RulesBlock =
  | { readonly type: "heading"; readonly text: TextContent }
  | { readonly type: "p"; readonly text: TextContent }
  | {
    readonly type: "list";
    readonly ordered?: boolean | undefined;
    readonly items: readonly TextContent[];
  };
