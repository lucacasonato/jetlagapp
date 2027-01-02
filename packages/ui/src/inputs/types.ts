import type { IconName } from "@jetlag/tokens";
import type { TextContent } from "../msg.ts";

/** One choice of a RadioGroup, SegmentedControl or Select. */
export interface ChoiceOption {
  /** What the control reports. Not shown. */
  readonly value: string;
  readonly label: TextContent;
  readonly description?: TextContent | undefined;
  /** At the end of the row, in the secondary colour: a distance, a count. */
  readonly trailing?: TextContent | undefined;
  readonly icon?: IconName | undefined;
  readonly disabled?: boolean | undefined;
}

/** What a ChecklistItem says about its line. */
export type ChecklistStatus =
  | "unchecked"
  | "checked"
  | "pass"
  | "fail"
  | "unknown";
