import type { TextContent } from "../msg.ts";

// The view-model of the demo screen: plain data, no behaviour. Real screens
// build theirs in a controller module. The story builds fixture view-models
// from `@jetlag/fixtures`.

export interface DemoScreenViewModel {
  /** The count of pending questions, as a message. */
  readonly pending: TextContent;
  readonly canAsk: boolean;
  readonly askLabel: TextContent;
  readonly askHint: TextContent;
}
