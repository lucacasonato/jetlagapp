// The view-model of the demo screen: plain data, no behaviour. Real screens
// build theirs in a controller module. TODO(TEST-01a): fixtures move to
// `@jetlag/fixtures`; stories take view-models from there only.

export interface DemoScreenViewModel {
  readonly pendingQuestions: number;
  readonly canAsk: boolean;
}

export const demoScreenFixtures = {
  idle: { pendingQuestions: 0, canAsk: true },
  waiting: { pendingQuestions: 2, canAsk: false },
} as const satisfies Record<string, DemoScreenViewModel>;
