# Corrections, disputes and the audit log: CorrectionCard, DisputeCard, CorrectionsPanel, CorrectionFlow, AuditLog

03 §5.13, 01 §8.3, §8.5. Status: `beta`. Message keys: `game.corrections.*`,
`game.audit.*` (all `draft`, in `messages/en/game-corrections.json`). They are
views (V2-17): who must agree, what a correction replaces and what the audit log
holds come from `@jetlag/rules` and the viewer's streams. The controller in
`apps/web` (`correction-model.ts`, `correction-desk.ts`, `audit-model.ts`) reads
them and hands over the plain shapes of `corrections.ts`.

## CorrectionCard

`request` (`RequestView`), `onApprove`, `onReject`, `onOverride`.

- The kind as the title, what changes (one line each), the reason, who asked and
  when, a status tag (Waiting, Applied, Rejected, Expired), and the dispute it
  settles. A request the host applied over a deadlock has a "Host override" tag.
- Open requests show how far each side is (`Hider team: 1 of 1`). Approve and
  Reject show only when the viewer can. The proposer's Reject says Withdraw.
- The host's override is a `HoldToConfirm` (a hold on the web, a swipe on
  phones): it decides for the other side. Before it opens (five minutes after
  the request, `HOST_OVERRIDE_AFTER`) the card says when it will.
- A closed request has no actions and stays in the list. Nothing is edited
  silently.
- `sending` turns the buttons off and says "Not delivered yet"; `refused` is a
  banner with the rules' reason in words.

## DisputeCard

`dispute` (`DisputeView`), `onPropose`, `onWithdraw`.

- What is disputed, who opened it, a status tag (Open, Stands, Overturned,
  Withdrawn) and whether the game was paused for it.
- An open dispute decides nothing (D5). It leads to a request that settles it
  ("Ask for a correction", with the subject chosen), or the one who opened it
  withdraws it.

## CorrectionsPanel

`view` (`CorrectionsView`) and the callbacks of both cards, `onDismiss`,
`onOpenAudit`.

- What the viewer asked that is on its way or was turned down, then the sections
  "Waiting for a decision", "Disputes" and "Decided", then a row to the audit
  log. An empty list says so.
- The button that starts a request is not here: the screen pins it at the bottom
  (primary actions sit where the thumb is, on every look).

## CorrectionFlow

`draft`, `kinds`, `sending`, `offline`, `failure`, `onSet`, `onSend`,
`onCancel`.

- A `Sheet` (the side panel on wide windows) in three steps: the kind (with who
  must agree), which one and the new value, and why. Kinds are the app's guided
  changes: change an answer, undo a curse clear, adjust the hider's time, remove
  a penalty, add a penalty. A kind with nothing to change is off and says so.
- A computed answer changes only when the location data was wrong (V2-1): the
  details step asks for that first, and the request needs both sides.
- Next and Send say why they are off (`stepReason`). Back keeps the choices.
  Nothing is sent before Send. Offline, the request waits in the outbox
  (`ProposeCorrection` is judged at receipt, 01 §8.6) and the sheet says so.

## AuditLog

`entries` (`AuditEntryView`), `filter`.

- Every event the viewer may see, oldest first: what happened, who, when and the
  event's own name. An event a correction took out of the game stays, marked
  "Replaced" with the correction that did it, where the viewer's stream carries
  the log position. A notice the viewer got instead of contents (the other
  side's hidden facts) is marked "Notice only" and shows nothing else.
- Filter: everything, or only corrections and disputes.

## What remains for `stable`

All of 04 §6.7: 310% font scale, screen reader passes, greyscale and CVD review,
device checks, design sign-off, `reviewed` copy, privacy review. Specific:

- The audit log does not show how late an offline intent arrived (01 §8.6): the
  server keeps the device's send time with the intent's outcome but no stream
  item carries it yet.
- Restore a discarded card and change the hiding station are in the rules but
  have no guided form here (a request made another way shows with its title).
