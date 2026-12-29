// The redactor's reminder, remembered in the browser: one key per run, so it
// shows the first time a photo is edited in each run and not again after a
// reload. Without storage it shows once per page load.
import { memoryReminder, type RedactReminder } from "./redact.ts";

const PREFIX = "jetlag.redact.reminder.";

function storage(): Storage | undefined {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

export function browserReminder(): RedactReminder {
  const fallback = memoryReminder();
  return {
    seen: (run) =>
      fallback.seen(run) || storage()?.getItem(PREFIX + run) === "1",
    markSeen: (run) => {
      fallback.markSeen(run);
      try {
        storage()?.setItem(PREFIX + run, "1");
      } catch {
        // The memory copy holds it for this page.
      }
    },
  };
}
