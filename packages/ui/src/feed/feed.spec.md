# Feed: FeedList, messages, voice, Composer, DeliveryStatus, OutboxSheet

04 §5.6, §5.9.12. Status: `beta`. Message keys: `feed.*` (all `draft`). Views
only (V2-17): every component renders from props and reports presses through
callbacks. Components that show a delivery state, a countdown or a time need a
`ClockProvider`.

## How the props line up with the backend

Shapes are in `feed.ts`. `@jetlag/ui` imports neither the API nor the client, so
the screen (SCR-09) maps one to the other.

| This package                  | SRV-11 (`packages/api/src/feed.ts`) and CLI-02b                                                                                                                                                                 |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `RichBlock`, `RichInline`     | `zBlock`, `zInline`: the markdown tree the server makes. Rendered by `RichText` with elements of its own. No raw text, no `{@html}`. A link that is not http, https or mailto is drawn as plain text.           |
| `MessageItem.content`         | `MessageBody`: `text`, `media`, `voice`, `location`. `deleted` stands for `body: null`.                                                                                                                         |
| `MediaThumb`, `VoicePlayback` | `zMessageMedia`, a voice message's `ready` and `waveform` (about 100 peaks, 0 to 255, SRV-07b). `waveform: null` draws flat bars.                                                                               |
| `Reaction`                    | `reactions[].by` turned into a count and `own`.                                                                                                                                                                 |
| `playedBy`                    | `playedBy`, which only the sender gets.                                                                                                                                                                         |
| `SoftBlock`                   | `Channel.softBlock` (`rule`, `until`). The screen words the reason. "Send anyway" is a hold (a slide on phones) and sends with `overrideSoftBlock`; the plain send is off meanwhile.                            |
| `DeliveryInfo`                | CLI-02b `DeliveryState`: `courier` is `sending`, `rejected` is `failed` with `problem` set to the catalog key and params of the server's error (V2-6). `queuedAt`, `deadline`, `attempts` come from the record. |
| `PendingIntent`               | An `OutboxRecord` with its summary worded. `discardable` follows the intent class.                                                                                                                              |

## Components

- `FeedList`: virtualised (`virtual.ts`, unit tested). Heights are measured and
  guessed until then. Stays at the latest while the viewer is there; scrolled
  up, new items raise a pill with a count, and the viewer's own message always
  scrolls into view. Earlier items load near the top and keep the place on
  screen. An `unread` item is the "new messages" line: the list opens with it a
  quarter of the way down and the first unread message below it, or at the
  bottom when all that follows the line fits on screen. With no line it opens at
  `start` (the viewer's last place, or the latest). `onViewed(id)` is for the
  read marker (the last item scrolled into view, once the list has opened) and
  `onPosition` reports where the viewer is, for the next opening. `role="feed"`
  with `role="article"` items; `scrollToItem(id)` is exported for the catch-up
  jump links. Rich card payloads come in as the `card` snippet. Day pills
  (`DayPill`) separate calendar days and float at the top while scrolling.
- `MessageBubble`: the frame every message shares. Own and other, grouped,
  edited, deleted, reply preview, reactions, delivery. Queued bubbles have a
  dashed outline and `DeliveryStatus` says why. Phone looks: a long press (or
  the context menu event, or the "More actions" button that shows on focus)
  opens `MessageFocus`. Web: hovering shows a reaction button, which opens
  `ReactionPopup`, and "More actions" (also a right click) opens the menu of
  reply, copy, edit and delete, whichever callbacks are given.
- `MediaMessage`: a grid of up to four with "+N", caption, per-file upload
  state. A file that is not ready cannot be opened. Opening hands the index to
  the screen, which shows `MediaViewer`.
- `VoiceMessage`: play or pause, waveform, a slider laid over it (name, value
  text, arrow keys, drag), 1×, 1.5× and 2×, unplayed dot, "played by" for the
  sender. Playback state is the caller's, so it can continue while the feed
  scrolls.
- `VoiceRecorder`: hold to record, release to send; slide to the start side to
  cancel ("‹ Slide to cancel" follows the finger and fades, and the mic drops
  into a bin); slide up to lock (a slim pill with a lock shrinks upward into the
  lock, clear of the mic), which leaves two rows over the field: the timer and a
  live waveform from the input level, then Discard, Pause and Send. Pause and
  Resume keep one recording (the source's `pause` and `resume`, from
  `media.audioPause.v1`); without them there is no Pause. A tap with a finger
  records nothing and says "Hold to record, release to send"; a mouse click, the
  keyboard and assistive technology start a locked recording, focus moves to
  Send, and Escape discards. A press under 400 ms is a tap, a recording under a
  second is not sent and a bubble over the mic says it was too short
  (`onDiscard("tooShort")`); one that stops with nothing in the file is not sent
  either, and the bubble says nothing was recorded (`onDiscard("empty")`). The
  limit (five minutes by default) stops and hands the recording over, and the
  time left shows in its last minute. The controller (`VoiceRecorder`) runs the
  source, the gestures and the haptics; `RecorderView` draws each state, and the
  stories show them held still. The source is a `RecorderSource`
  (`recorder.ts`): native through the bridge (NAT-07a), the web through
  `MediaRecorder`, injected as a prop. The source reports the elapsed time and
  the level, so nothing measures time here. The gesture rules are in
  `recorderStep` (pure, unit tested). Its haptics are the patterns of
  `VOICE_HAPTICS` (`voice-haptics.ts`): one entry each for start, stop, lock,
  cancel and the selection tick at the halfway mark of a slide, each a run of
  the system's built-in generators, played through the haptics service and also
  reported through `onHaptic`. Movement follows the motion springs; with reduced
  motion nothing pulses, moves or bins. A long press that opens a message's menu
  plays a medium impact, a swipe to reply a light one.
- `LocationPinMessage`: static map picture, label and accuracy, "Show on map"
  and "Directions". Never writes coordinates as text.
- `SystemEventMessage`: `default`, `reconciled` and `catchUp` (a collapsible
  summary with jump links).
- `RichCardMessage`: the shell. Kind label, title, one accessible summary on the
  group, the header as the way to the detail page, delivery as a block. The card
  itself (P4, P5) is passed as children.
- `ReactionBar`: the reactions under a message. A chip shows the emoji and the
  count; its name adds whether the viewer is one of them.
- `ReactionPill`: the viewer's six default reactions and "+", a toolbar (arrow
  keys, Home, End). The viewer's own reactions are ringed and pressed, and
  pressing one takes it back.
- `MessageFocus` (phone looks, like WhatsApp and Signal): the chat blurs and
  dims, the message lifts where it was (moved only as far as it must,
  `focus-layout.ts`), the pill sits above it and the actions below (Delete in
  red). "+" opens `EmojiPicker` in a sheet, with the message and pill above it.
  A tap outside, Escape or closing the sheet closes it. A long press plays a
  medium impact and a reaction a selection tick (`useHaptics`).
- `ReactionPopup` (web): the pill anchored above the message, and "+" opens
  `EmojiPicker` in a popover (a sheet in a narrow window).
- `EmojiPicker`: search, "Default reactions" with Edit (six slots and the skin
  tone), "Frequently used", and Unicode's categories with a bar at the bottom
  that jumps to each. The dataset is `emojibase-data` (pinned), loaded on first
  open as a chunk of its own, up to Emoji 15.1 so the glyphs exist on the phones
  people carry (`emoji-data.ts`). The grid is one Tab stop with arrow keys by
  row and column; ArrowDown from the search enters it and Enter picks the first
  result. Every emoji is named by its CLDR name.
- Reaction prefs (`reaction-prefs.ts`): the six defaults, how often each emoji
  was used and the skin tone, per user, saved through a `PrefsStorage` the app
  gives (`setReactionPrefsContext`). Any emoji the server accepts can be a
  reaction, up to three different ones per member on a message.
- `Composer`, `AttachmentTray`, `UploadProgress`: text, attach menu (camera,
  library, location), reply, soft block, offline, voice. The field grows with
  its text. Enter sends with a fine pointer, Shift+Enter makes a line, on touch
  Enter makes a line. `value` is bindable. Files start uploading when they are
  attached; the screen owns that and passes `upload`.
- `DeliveryStatus` (`inline`, `badge`, `block`) and `OutboxSheet`: the ladder of
  04 §5.9.12, in `deliveryView` (pure, unit tested). Sheet order is deadline
  items first, then oldest first (`orderOutbox`).

## Decisions the plan left open

- Locked recording has Discard and Send. There is no separate Stop that would
  keep the recording for review.
- "Edit window" and "who may delete" are the screen's: `FeedActions.canEdit` and
  `canDelete` take the message.
- Day pills are counted in the viewer's zone (the device's, `timeZone` overrides
  it), not the room's: they answer "when did I see this". The rules are in
  `days.ts` (pure, unit tested): a pill above the first item of each day, above
  the "new messages" line when both fall on one spot, "Today" and "Yesterday"
  from the clock, the year only when it is not this year. The pill is a heading
  inside the first article of its day, because a `feed` may hold only articles.
  A copy floats at the top while the viewer scrolls through the day; it is read
  from the drawn items, so it follows measured heights, and the next day's pill
  pushes it out.
- `:jl:duration` with `style=digital largestUnit=minute` writes `00:42`. A voice
  message and the recorder timer use it.
- Reconciliation and catch-up lines come in as `SystemItem`s the sync layer
  makes (`variant`, `detail`, `counts`). Nothing here decides when.
- `FormattingToolbar` and `TypingIndicator` (04 §5.6) are not built. The task
  list for DS-07 does not name them, and open question 10 (toolbar or
  markdown-lite) is not settled.

## What remains for `stable`

All: 310% font scale, screen reader passes (VoiceOver and TalkBack on the feed,
the slider over the waveform, the recorder gestures and the lock alternative),
greyscale and CVD review, device checks, design sign-off, `reviewed` copy, and
the 04 §6.7 manual checks. Specific:

- Press-and-hold and slide on real touch devices and with a screen reader's
  double tap and hold, and the haptics (NAT-07a, NAT-04b).
- The recorder source for the web (`MediaRecorder`, format fallbacks) and for
  the shells. The fake source in `testing.ts` is the only one here.
- Virtualisation under long real feeds (hundreds of items, tall media, font
  scaling): measured on devices. Safari has no scroll anchoring, so the list
  compensates itself; check it there.
- Playback while scrolling and in the background, which belongs to the audio
  engine of the screen (SCR-09, NAT).
- `MediaViewer` wiring for media messages and the "Directions" hand-off.
- Visual baselines (none are committed for these stories).
- The connectivity toolbar and scenario player (04 §6.5) still drive
  `DeliveryStatus` with the gallery's own buttons.
- Copy review of every `feed.*` message against `messages/VOICE.md`.
- `FormattingToolbar` and `TypingIndicator` once the feed screen needs them.
