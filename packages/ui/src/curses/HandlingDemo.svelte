<!--
  Story harness for CurseHandling: a pretend shell and server. A request for a
  file adds an item that is uploading; "Server accepts" and "Connection fails"
  stand in for the network, "Time passes" ends a stay. Every intent the
  screen sends is logged for the tests, in order, as `claim`, `dwell`,
  `doorway:Name`, `mapping:a/b` and the like.
-->
<script lang="ts">
  import { cardMessages, value } from "@jetlag/fixtures/messages";
  import Button from "../actions/Button.svelte";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import { storyPictures } from "../storydata-cards.ts";
  import { storyClockStart } from "../storydata-game.ts";
  import ClockStage from "../time/ClockStage.svelte";
  import type { CurseTimer } from "./curses.ts";
  import CurseHandling from "./CurseHandling.svelte";
  import type { EvidenceItem, EvidenceSource } from "./evidence.ts";
  import type { Handle, HandlingStatus } from "./handling.ts";

  interface Props {
    scenario:
      | "gate"
      | "dwell"
      | "claimed"
      | "hangman"
      | "constraint"
      | "constraintNote"
      | "watch"
      | "doorways"
      | "spotty"
      | "forced"
      | "refused"
      | "notDelivered";
    offline?: boolean;
  }

  const { scenario, offline = false }: Props = $props();

  const at = storyClockStart();
  const CATEGORIES = ["matching", "measuring", "radar", "thermometer", "photo", "tentacle"] as const;
  const timer = (id: string, label: CurseTimer["label"], minutes: number): CurseTimer => ({
    id,
    kind: "curse",
    label,
    deadline: at.add({ minutes }),
    startedAt: at,
  });

  let items = $state<EvidenceItem[]>([]);
  let caption = $state("");
  let log = $state<string[]>([]);
  let started = $state(false);
  let met = $state(false);
  // svelte-ignore state_referenced_locally
  let claimed = $state(scenario === "claimed");
  let satisfied = $state(false);
  let forcedDone = $state(false);
  let losses = $state(1);
  let owed = $state(2);
  let disabled = $state<string | null>(null);
  let mapping = $state<readonly string[]>(CATEGORIES);
  let counter = 0;

  const status = $derived<HandlingStatus>(
    scenario === "refused"
      ? { pending: [], refused: cardMessages.refusedClaim }
      : scenario === "notDelivered"
      ? { pending: ["ClaimCurseClear"], refused: undefined }
      : { pending: [], refused: undefined },
  );

  const handle = $derived.by<Handle>(() => {
    const gate = {
      requirement: cardMessages.requirement.photo,
      evidence: ["photo" as const],
      status: claimed ? ("claimed" as const) : ("open" as const),
      dwell: undefined,
      cooldown: undefined,
      subgame: undefined,
      blocked: undefined,
    };
    switch (scenario) {
      case "gate":
      case "claimed":
      case "refused":
      case "notDelivered":
        return { gate };
      case "dwell":
        return {
          gate: {
            ...gate,
            requirement: cardMessages.requirement.stay,
            dwell: {
              duration: Temporal.Duration.from({ minutes: 10 }),
              started,
              timer: started ? timer("dwell", cardMessages.timer.dwell, 10) : undefined,
              met,
            },
            blocked: met ? undefined : { key: started ? "game.curse.blocked.dwell" : "game.curse.blocked.dwellFirst" },
          },
        };
      case "hangman": {
        const last = losses >= 3;
        return {
          gate: {
            ...gate,
            subgame: "hangman" as const,
            blocked: last ? { key: "game.curse.blocked.finalWait" } : undefined,
          },
          hangman: {
            losses,
            limit: 3,
            finalWait: last ? timer("final", cardMessages.timer.finalWait, 5) : undefined,
          },
        };
      }
      case "constraint":
      case "constraintNote":
        return {
          constraint: {
            text: cardMessages.constraint,
            remaining: satisfied ? 0 : 2,
            total: 3,
            satisfied,
            evidence: scenario === "constraint" ? ["photo"] : [],
          },
        };
      case "watch":
        return {
          watch: { text: cardMessages.watch, award: Temporal.Duration.from({ minutes: 10 }), open: true, triggers: 1 },
        };
      case "doorways":
        return { doorways: { cooldown: Temporal.Duration.from({ minutes: 5 }) } };
      case "spotty":
        return { spotty: { mapping, disabled, owed, editable: owed === 2, faces: 6 } };
      case "forced":
        return { forced: { text: cardMessages.forced, done: forcedDone } };
    }
  });

  function request(source: EvidenceSource): void {
    counter += 1;
    items = [...items, {
      id: `item-${counter}`,
      kind: source === "video" ? "video" : "photo",
      src: source === "video" ? undefined : storyPictures().first,
      alt: cardMessages.evidenceAlt,
      upload: offline ? "queued" : "uploading",
      progress: 0.4,
    }];
  }

  const update = (upload: EvidenceItem["upload"]) => (items = items.map((item) => ({ ...item, upload })));
  const note = (entry: string) => (log = [...log, entry]);
</script>

<ClockStage start={at} scrub={false}>
  <Stack gap="400">
    <CurseHandling
      {handle}
      evidence={items}
      bind:caption
      {offline}
      {status}
      categories={CATEGORIES}
      onRequest={request}
      onRemove={(id) => (items = items.filter((item) => item.id !== id))}
      onRetry={(id) => (items = items.map((item) => item.id === id ? { ...item, upload: "uploading" } : item))}
      onClaim={() => {
        note("claim");
        claimed = true;
      }}
      onDwell={() => {
        note("dwell");
        started = true;
      }}
      onSatisfy={() => {
        note("satisfy");
        satisfied = true;
      }}
      onWatch={() => note("watch")}
      onHangmanLost={() => {
        note("lost");
        losses += 1;
      }}
      onDoorway={(name) => note(`doorway:${name}`)}
      onForced={() => {
        note("forced");
        forcedDone = true;
      }}
      onMapping={(next) => {
        note(`mapping:${next.join("/")}`);
        mapping = next;
      }}
      onRoll={(face) => {
        note(`roll:${face ?? "app"}`);
        owed -= 1;
        disabled = mapping[(face ?? 3) - 1] ?? null;
      }}
    />
    <Stack gap="200" align="start">
      <Button label={cardMessages.action.accept} variant="tertiary" onPress={() => update("submitted")} />
      <Button label={cardMessages.action.fail} variant="tertiary" onPress={() => update("failed")} />
      {#if scenario === "dwell"}
        <Button label={cardMessages.action.answer} variant="tertiary" onPress={() => (met = true)} />
      {/if}
    </Stack>
    <span data-testid="handling"><Text msg={value(log.length === 0 ? "none" : log.join(","))} role="footnote" tone="secondary" numeric /></span>
  </Stack>
</ClockStage>
