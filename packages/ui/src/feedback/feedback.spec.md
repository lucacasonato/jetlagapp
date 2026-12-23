# Feedback: Toast, Banner, EmptyState, ErrorState

04 §5.3. Status: `beta`.

Tones: `neutral`, `info`, `success`, `warning`, `danger`. Each tone except
`neutral` has an icon, so meaning never rests on colour.

## Toast and ToastHost

`ToastHost` is placed once in the app root. It provides a queue
(`getToasts().show({ msg, tone, action, duration })`, `dismiss`) and shows the
toasts. `Toast` is one toast, for previews.

- Toasts sit in a polite live region named "Notifications"; a new toast is
  announced and does not take focus. The region stays active under a modal
  layer.
- Default time 4 s. With an action: at least 6 s (WCAG 2.2.1). Hover or focus
  holds the timer; leaving restarts the full time. At most three show at once
  (the oldest is dropped). `duration` is a `Temporal.Duration`.
- The queue is plain logic (`toasts.ts`), unit tested with fake timers.
- Every toast has a dismiss button. An action closes the toast.
- iOS: a pill at the top centre. Android: along the bottom edge. Web: at the
  bottom end.
- Reduced motion: the slide-in is instant.

## Banner

`tone`, `title`, `body`, `actions`, `dismissible`, `onDismiss`, `urgent`.

- Persistent and inline; it does not time out. Role `status`; `urgent` uses
  `alert`, for the few cases that must interrupt.
- Actions are text buttons in the tone's colour.

## EmptyState

`variant` (`empty`, `locked`), `icon`, `illustration`, `title`, `body`,
`action`, `onWhy`, `level`.

- The title is a heading. The icon is decoration in a hexagon.
- `locked`: a lock icon, the reason as the body, the action as "Unlock" and an
  optional "Why?" button.

## ErrorState

`title`, `body`, `onRetry`, `retryLabel`, `details`, `busy`, `level`.

- Retry defaults to "Try again". Details sit behind a "Details" disclosure.
- Busy keeps full contrast and is announced as busy.

## Message keys

`common.action.dismiss`, `common.action.retry`, `common.action.details`,
`common.action.why`, `a11y.toast.region`. Titles, bodies and action labels come
from props.

## Remaining for `stable`

The common list (see `overlays.spec.md`), and:

- Toast: iOS HUD and Android snackbar placement against safe areas and the tab
  bar (needs DS-05); screen reader announcement check on both platforms; haptic
  on the danger tone (no haptics service yet).
- Banner: screen reader check that an inserted banner is announced once.
- EmptyState: illustration slot is untested with real art.
- ErrorState: the busy retry shows no spinner yet. It uses the stand-in action
  button; `Button` (DS-04a) replaces it and adds one.
- The action button in these components is an internal stand-in for `Button`
  (DS-04a). Swapping it changes `internal/ActionButton.svelte` only.
