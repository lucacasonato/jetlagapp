import type { IconName } from "@jetlag/tokens";
import type { TextContent } from "../msg.ts";

export interface MenuItem {
  readonly id: string;
  readonly label: TextContent;
  readonly icon?: IconName;
  readonly destructive?: boolean;
  readonly disabled?: boolean;
  /** Makes the item a checkbox in the given state. */
  readonly checked?: boolean;
}

export type MenuEntry =
  | (MenuItem & { readonly kind?: "item" })
  | {
    readonly kind: "group";
    readonly label?: TextContent;
    readonly items: readonly MenuItem[];
  }
  | { readonly kind: "divider" };

export interface ItemRow {
  readonly item: MenuItem;
  readonly index: number;
}

export type Row =
  | ({ readonly type: "item" } & ItemRow)
  | { readonly type: "divider" }
  | {
    readonly type: "group";
    readonly id: string;
    readonly label: TextContent | undefined;
    readonly items: readonly ItemRow[];
  };
