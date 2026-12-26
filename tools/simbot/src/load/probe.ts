// What the orchestrator watches while the shards play: the server process
// (CPU time and resident memory, when it runs on this machine), health
// probes (a request every second, as a proxy for how late the server's event
// loop answers), and this machine's load.
import { Histogram } from "./histogram.ts";

export interface ProcessSample {
  /** Seconds of CPU the process has used in total. */
  cpuSeconds: number;
  rssMb: number;
}

/** `ps` prints `1:23.45` on macOS and `[dd-][hh:]mm:ss` on Linux. */
export function parseCpuTime(text: string): number {
  let rest = text.trim();
  let days = 0;
  const dash = rest.indexOf("-");
  if (dash >= 0) {
    days = Number(rest.slice(0, dash));
    rest = rest.slice(dash + 1);
  }
  const parts = rest.split(":").map(Number);
  let seconds = 0;
  for (const part of parts) seconds = seconds * 60 + part;
  return days * 86_400 + seconds;
}

export async function sampleProcess(
  pid: number,
): Promise<ProcessSample | null> {
  try {
    const out = await new Deno.Command("ps", {
      args: ["-o", "cputime=,rss=", "-p", String(pid)],
      stdout: "piped",
      stderr: "null",
    }).output();
    const fields = new TextDecoder().decode(out.stdout).trim().split(/\s+/);
    if (fields.length < 2) return null;
    return {
      cpuSeconds: parseCpuTime(fields[0]!),
      rssMb: Number(fields[1]) / 1024,
    };
  } catch {
    return null;
  }
}

export interface Watch {
  stop(): Promise<WatchResult>;
}

export interface WatchResult {
  /** Seconds the watch ran. */
  seconds: number;
  server: {
    sampled: boolean;
    /** Average CPU over the run, in cores (1.0 is one busy core). */
    cpuCoresAvg: number;
    /** The busiest 5 s window, in cores. */
    cpuCoresPeak: number;
    rssMbStart: number;
    rssMbPeak: number;
    rssMbEnd: number;
  };
  health: {
    probes: number;
    failures: number;
    rtt: ReturnType<Histogram["toJSON"]>;
  };
  machine: { cpus: number; loadStart: number; loadEnd: number };
}

/** Starts watching. `url` is where `/healthz` is. */
export function watch(options: { url: string; pid: number | null }): Watch {
  const started = performance.now();
  const rtt = new Histogram();
  let probes = 0;
  let failures = 0;
  const samples: { at: number; cpu: number; rss: number }[] = [];
  let running = true;
  const loadStart = load();

  const takeSample = async () => {
    if (options.pid === null) return;
    const sample = await sampleProcess(options.pid);
    if (sample !== null) {
      samples.push({
        at: performance.now(),
        cpu: sample.cpuSeconds,
        rss: sample.rssMb,
      });
    }
  };
  const loop = (async () => {
    await takeSample();
    while (running) {
      const t0 = performance.now();
      probes++;
      try {
        const response = await fetch(`${options.url}/healthz`, {
          signal: AbortSignal.timeout(5_000),
        });
        await response.body?.cancel();
        if (response.ok) rtt.add(performance.now() - t0);
        else failures++;
      } catch {
        failures++;
      }
      await takeSample();
      const wait = 1_000 - (performance.now() - t0);
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    }
  })();

  return {
    async stop() {
      running = false;
      await loop;
      await takeSample();
      const seconds = (performance.now() - started) / 1000;
      const first = samples[0];
      const last = samples.at(-1);
      let peak = 0;
      if (first !== undefined && last !== undefined) {
        // The busiest window of about five seconds.
        for (let i = 0; i < samples.length; i++) {
          const a = samples[i]!;
          const b = samples.find((s) => s.at - a.at >= 5_000);
          if (b === undefined) break;
          peak = Math.max(peak, (b.cpu - a.cpu) / ((b.at - a.at) / 1000));
        }
      }
      const elapsed = first === undefined || last === undefined
        ? 0
        : (last.at - first.at) / 1000;
      return {
        seconds,
        server: {
          sampled: samples.length > 1,
          cpuCoresAvg: first === undefined || last === undefined || elapsed <= 0
            ? 0
            : round((last.cpu - first.cpu) / elapsed),
          cpuCoresPeak: round(peak),
          rssMbStart: round(first?.rss ?? 0),
          rssMbPeak: round(Math.max(0, ...samples.map((s) => s.rss))),
          rssMbEnd: round(last?.rss ?? 0),
        },
        health: { probes, failures, rtt: rtt.toJSON() },
        machine: {
          cpus: navigator.hardwareConcurrency,
          loadStart: round(loadStart),
          loadEnd: round(load()),
        },
      };
    },
  };
}

/** The one-minute load average, or 0 when the run may not read it. */
function load(): number {
  try {
    return Deno.loadavg()[0] ?? 0;
  } catch {
    return 0;
  }
}

const round = (n: number): number => Math.round(n * 100) / 100;
