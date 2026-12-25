// The text a run prints.
import type { Report } from "./game.ts";

export function summary(report: Report): string[] {
  const lines = [
    `${report.ok ? "ok" : "FAILED"}: game ${report.status}` +
    (report.winner === null ? "" : `, winner ${report.winner.teamId}`),
    `players ${report.players}, seed ${report.seed}, ${report.ticks} ticks, ` +
    `${report.simMinutes} min of game time in ${report.wallSeconds} s`,
    `accepted ${JSON.stringify(report.accepted)}`,
    `refused ${JSON.stringify(report.refused)}`,
    `questions ${report.questions.join(", ")}`,
    `realtime ${
      report.realtime.map((r) =>
        `${r.bot}: ${r.events} events, ${r.reconnects} reconnects` +
        (r.behind.length > 0 ? `, behind in ${r.behind.join(" ")}` : "")
      ).join("; ")
    }`,
    `server errors ${report.serverErrors}, failed requests ${report.failures.length}, ` +
    `server warnings ${report.serverLog.length}`,
    `action hash ${report.actionHash}`,
  ];
  for (const f of report.failures.slice(0, 10)) {
    lines.push(`  ${f.bot} ${f.call}: ${f.status} ${f.code}`);
  }
  for (const line of report.serverLog.slice(0, 10)) lines.push(`  log ${line}`);
  return lines;
}
