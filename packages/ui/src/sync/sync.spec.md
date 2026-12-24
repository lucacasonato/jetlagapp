# Sync: ConnectionStatusBanner, SyncStatusIndicator

04 §5.4, §5.9.12. Status: `beta`. Message keys: `sync.banner.*`, `sync.status.*`
(all `draft`). Both need a `ClockProvider` for "last synced".

## ConnectionStatusBanner

`state` (`online`, `reconnecting`, `offline`, `maintenance`, `degraded`),
`retryAt`, `pendingCount`, `urgentPending`, `lastSyncedAt`, `onOpenOutbox`,
`confirmFor`, `now`. Hidden while online. Coming back online shows "Back online"
for 2 s. `urgentPending` (an item with a running deadline) makes offline the
solid "Your answer has not been delivered" (`role="alert"`, announced
assertively once). The state is given; the component measures nothing. Each
state has an icon and words.

## SyncStatusIndicator

`state` (`synced`, `syncing`, `pending`, `offline`, `error`), `pendingCount`,
`lastSyncedAt`, `onPress`. A check, a spinner, a count, "Offline · 3 min" or an
error mark, always with words. With `onPress` it is a button for the outbox
sheet; the name contains the visible text and adds detail ("Offline · 3 min.
ago. Last synced 3 minutes ago.").

## What remains for `stable`

All: 310% font scale, screen reader passes, greyscale and CVD review, device
checks, design sign-off, `reviewed` copy. Specific:

- Both: the connectivity toolbar and scenario player (04 §6.5) are not built, so
  the gallery drives them with its own buttons; wiring to `SyncProvider` is
  CLI-02b. `DeliveryStatus` and `OutboxSheet` are DS-07.
- ConnectionStatusBanner: placement under the top bar, which is the shell's
  (SCR-07a), and the reconciliation system events.
