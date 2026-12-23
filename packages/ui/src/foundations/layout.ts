import type { Snippet } from "svelte";
import type { Space } from "./space.ts";

export type Align = "start" | "center" | "end" | "stretch" | "baseline";
export type Justify = "start" | "center" | "end" | "between";
export type LayoutElement =
  | "div"
  | "section"
  | "article"
  | "header"
  | "footer"
  | "nav"
  | "main"
  | "aside"
  | "ul"
  | "ol"
  | "li"
  | "span";

/** Props shared by Box, Stack, Inline and Grid. */
export interface LayoutProps {
  as?: LayoutElement;
  padding?: Space | undefined;
  paddingInline?: Space | undefined;
  paddingBlock?: Space | undefined;
  gap?: Space | undefined;
  align?: Align | undefined;
  justify?: Justify | undefined;
  /** Let the box grow into free space of a flex parent. */
  grow?: boolean;
  role?: string | undefined;
  id?: string | undefined;
  /** Id of the element that names this one. */
  labelledby?: string | undefined;
  children: Snippet;
}
