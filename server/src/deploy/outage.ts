// The measured outage of a deploy (05 §10.4): from the old process's last
// heartbeat to the moment this one is ready. The window comes from the same
// heartbeat row that drives outage grace (05 §2.3), so the number and the
// deadline extension agree.
import { balance } from "@jetlag/time";
import type { OutageWindow } from "../game/heartbeat.ts";
import type { Logger } from "../log.ts";
import { recordDeployOutage } from "../metrics.ts";
import type { DeployState, MeasuredOutage } from "./state.ts";

/**
 * Records the outage if there was one: a structured log line, a histogram
 * sample, and the value the admin route reports. `window.to` is when this
 * process began booting, `readyAt` when it started listening.
 */
export function recordBootOutage(options: {
  window: OutageWindow | undefined;
  readyAt: Temporal.Instant;
  state: DeployState;
  logger: Logger;
}): MeasuredOutage | undefined {
  const { window, readyAt, state, logger } = options;
  if (window === undefined) return undefined;
  const measured: MeasuredOutage = {
    from: window.from,
    readyAt,
    outage: balance(window.from.until(readyAt)),
    boot: balance(window.to.until(readyAt)),
  };
  state.recordOutage(measured);
  recordDeployOutage(measured.outage.total("seconds"));
  logger.info("deploy.outage", {
    outage: measured.outage.toString(),
    boot: measured.boot.toString(),
    from: measured.from,
    readyAt,
  });
  return measured;
}
