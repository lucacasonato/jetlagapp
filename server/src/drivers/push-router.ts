import type {
  PushMessage,
  PushPlatform,
  PushProvider,
  PushResult,
  PushTarget,
} from "./push.ts";

/**
 * Sends each push through the provider for its platform. A platform without a
 * provider fails and is not retried.
 */
export class RoutingPushProvider implements PushProvider {
  readonly #providers: Partial<Record<PushPlatform, PushProvider>>;

  constructor(providers: Partial<Record<PushPlatform, PushProvider>>) {
    this.#providers = providers;
  }

  send(target: PushTarget, message: PushMessage): Promise<PushResult> {
    const provider = this.#providers[target.platform];
    return provider === undefined
      ? Promise.resolve({ status: "failed", retryable: false })
      : provider.send(target, message);
  }
}
