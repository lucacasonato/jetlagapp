<!--
  The audit log screen (controller, 03 §5.13, 01 §8.3): every event the viewer
  may see, oldest first, from the game's local copy. What a correction
  replaced stays, marked. Times are in the room's time zone, like the rest of
  the game's clock times (03 §8).
-->
<script lang="ts">
  import { AuditLog, getMessagesContext } from "@jetlag/ui";
  import { auditEntries } from "./controllers/audit-model.ts";
  import { getGameRuntime } from "./game-runtime.ts";
  import GameStateFrame from "../views/GameStateFrame.svelte";
  import Screen from "./Screen.svelte";

  const runtime = getGameRuntime();
  const messages = getMessagesContext();

  // Reading the snapshot follows the game: its items are the viewer's log.
  const entries = $derived(
    runtime.snapshot.kind === "ready"
      ? auditEntries(runtime.controller.items(), {
        facts: runtime.snapshot.facts,
        resolve: (r) => messages.resolve(r),
      })
      : undefined,
  );
</script>

<Screen id="gameAudit">
  {#if entries === undefined}
    <GameStateFrame state="loading" />
  {:else}
    <AuditLog {entries} />
  {/if}
</Screen>
