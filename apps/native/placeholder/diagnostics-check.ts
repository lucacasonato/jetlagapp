// TODO(CLI-01): goes away with the placeholder. A check of the diagnostics
// bridge (NAT-08b): how the last session ended and how often the web view lost
// its content process. Built in with `JETLAG_DIAGNOSTICS_CHECK=1`. The result
// is a line on the page and in the log that a hand check or a flow reads.
import type { JetlagBridge } from "@jetlag/bridge";

export async function runDiagnosticsCheck(
  bridge: JetlagBridge,
  say: (line: string) => void,
): Promise<void> {
  const end = await bridge.diagnostics.lastSessionEnd();
  const crashes = await bridge.diagnostics.webViewCrashes();
  const line = document.createElement("p");
  line.id = "diagnostics-result";
  line.textContent = `diagnostics lastSessionEnd=${end.kind} at=${
    end.at ?? "none"
  } webViewCrashes=${crashes}`;
  document.body.prepend(line);
  say(line.textContent);
}
