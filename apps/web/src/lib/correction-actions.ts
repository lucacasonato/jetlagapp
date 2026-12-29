// The actions a question's page and a curse's page add to their top bar: ask
// for a correction of what they show (03 §5.13), and for an answer, say it is
// wrong (a dispute). Both open the sheet or send the intent through the
// correction desk; the pages do not know the desk.
import type { MsgRef } from "@jetlag/i18n";
import type { BarAction } from "@jetlag/ui";
import { deriveKinds } from "./controllers/correction-model.ts";
import type { GameRuntime } from "./game-runtime.ts";
import { ref } from "./screens.ts";

export interface CorrectionSubject {
  readonly kind: "question" | "curse";
  readonly id: string;
}

/** Whether the viewer may ask for a correction of this subject. */
export function correctionActions(
  runtime: GameRuntime,
  subject: CorrectionSubject,
  resolve: (ref: MsgRef) => string,
  openCorrections: () => void,
): BarAction[] {
  const snapshot = runtime.snapshot;
  if (snapshot.kind !== "ready" || snapshot.ended) return [];
  if (snapshot.model.role === "spectator") return [];
  const kinds = deriveKinds(snapshot.state, snapshot.facts, resolve);
  const kind = subject.kind === "question"
    ? "fix_answer" as const
    : "revert_curse_clear" as const;
  const known =
    kinds.find((k) => k.id === kind)?.targets.some((t) =>
      t.id === subject.id
    ) === true;
  const answered = subject.kind === "question" && snapshot.state.runs.some(
    (run) =>
      run.questions.some((q) => q.id === subject.id && q.answer !== null),
  );
  return [
    {
      id: "propose-correction",
      icon: "game.flag",
      label: ref("game.corrections.propose"),
      onPress: () =>
        runtime.corrections.open(
          known ? { kind, target: subject.id } : {},
        ),
    },
    ...(answered
      ? [{
        id: "dispute-answer",
        icon: "ui.warning" as const,
        label: ref("game.corrections.dispute.answer"),
        onPress: () => {
          void runtime.corrections.openDispute({
            kind: "question",
            id: subject.id,
          });
          openCorrections();
        },
      }]
      : []),
  ];
}
