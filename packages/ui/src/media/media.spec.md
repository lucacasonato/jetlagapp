# Media: MediaViewer, QrScanner, PhotoRedactor

04 §5.3. Status: `beta`.

## MediaViewer

`open`, `items` (`MediaItem`: `id`, `kind` image or video, `src`, `poster`,
`alt`, `caption`, `withheld`), `index`, `onShare(id)`, `onSave(id)`, `onClose`.

- Modal and full screen on black in every theme. Escape closes it and focus
  returns to the opener. The close button and the position sit under the status
  bar and the controls above the home indicator (shell insets); previous and
  next float over the edges of the picture, and zoom, share and save are one row
  that never wraps.
- Zoom (images): pinch, wheel, double press, the zoom buttons and plus and
  minus, from 1x to 4x. A drag pans a zoomed picture and stops at its edge. The
  maths is `zoom.ts` (unit tested). A new item starts fitted.
- Several items: previous and next buttons and the arrow keys (mirrored in
  right-to-left text), and "2 of 4". A control that turns disabled while it has
  focus hands focus back to the viewer, so the keys keep working.
- Video uses the platform player with its controls, no download item and no
  picture-in-picture.
- Metadata: an item has no field for a file name, size, time or place. The
  picture has no `title`, no download name and `referrerpolicy="no-referrer"`;
  upload and the media worker strip EXIF and GPS (D6).
- Visibility: an item marked `withheld` is not drawn. The viewer shows a
  placeholder ("Not available") and never its address, alt text or caption, and
  offers no zoom, share or save for it. The caller decides what is withheld from
  the viewer's role (03 §2.8) and should not send what the viewer may never see.
  Share and save report the item `id`, so the viewer never hands out an address.

## QrScanner

`source` (a `QrSource`), `onResult(text)`, `onManual`, `autoStart`, `torch`.

- States: permission needed (an explanation and "Allow camera"), scanning (the
  preview, a viewfinder, the hint, a torch when the camera has one), result
  ("Code found") and error (camera blocked, or not supported).
- Entering the code by hand is a button in every state.
- A source is data, not logic in the view (V2-17). `qr.ts`:
  - `createWebQrSource`: `getUserMedia` (rear camera), then `BarcodeDetector`
    when the browser has it, else `jsqr` loaded on demand. Stops the camera when
    it ends or is aborted. Maps a refused permission to `denied`, no camera to
    `unsupported`, anything else to `failed`.
  - `createNativeQrSource(scan)`: the app passes a function that calls the
    bridge's `qr.scan()` (VisionKit on iOS, ML Kit on Android). It has its own
    screen, so the view draws no preview.
- The scanner stops when the component goes away. `onResult` runs once.

## PhotoRedactor

`open`, `src`, `alt`, `marks` (`RedactMark[]`), `tool` (`pixelate`, `box` or
`move`), `reminder` (`{ title, body? }`), `confirm`
(`{ label, description?,
checked, hint? }`), `sendLabel`, `skipLabel`, `busy`,
`onTool`, `onMark`, `onUndo`, `onReset`, `onSend`, `onSkip`, `onCancel`,
`onDismissReminder`, `onConfirm`.

- Hides parts of a photo before it is sent. The marks are the caller's: the view
  reports each finished mark and draws the ones it is given. A mark is in
  picture coordinates from 0 to 1 (`redact.ts`), so it means the same at any
  zoom and export size. The caller burns the marks into the pixels it sends
  (apps/web `redact-pixels.ts`): a pixelate stroke turns what it covers into the
  mean colour of its mosaic cell (24 cells on the long side, `cellSize`, so
  neither lettering nor the shape of a sign survives), a box turns it black. The
  preview draws the same mosaic and boxes.
- Tools are toggle buttons (`aria-pressed`); the selected one takes the accent
  colour. A one-finger or mouse drag paints or spans a box; Move pans. Two
  fingers pinch and pan and never draw; a mark begun before the second finger is
  dropped. The wheel, the zoom buttons (floating in the corner of the picture)
  and plus and minus zoom from 1x to 6x. The brush keeps its width on screen, so
  zooming in places marks more precisely. A box smaller than 6 CSS pixels is a
  slip and is not reported.
- The bar holds Cancel (text on iOS, a close icon elsewhere), the title and Undo
  (also Ctrl+Z or Cmd+Z). Reset sits at the end of the tool row. Both are
  disabled without marks. Escape cancels.
- `reminder` is a one-line tip at the top in regular weight, with "More" for the
  full text (`body`) and a dismiss button, announced politely once each time it
  appears.
- `confirm` adds a checkbox; Send waits for it and `confirm.hint` says why next
  to it. Send is the one primary action and sends what is on screen, marked or
  not. `onSkip` (sending without the marks) is a quiet text button, shown only
  once there are marks. `busy` disables the actions while the caller makes or
  sends the picture.
- Layout: a phone stacks the bar, the tip, the picture, the tools and the
  actions, with the primary action at the bottom above the home indicator, and
  the picture takes all the height left. From 50rem wide (container query) the
  picture takes the start and a side column holds the tip, the tools and the
  actions. The chrome follows the theme; the picture sits on the sunken surface.
  The picture loads once per `src`.
- The picture is drawn on a canvas inside an element with the `img` role and the
  `alt` text.

## Message keys

`common.action.share`, `common.action.save`, `common.action.zoomIn`,
`common.action.zoomOut`, `common.action.previous`, `common.action.next`,
`common.action.close`, `common.media.withheld`, `a11y.media.position`,
`a11y.media.viewer`, `common.scan.*`, `a11y.scan.viewfinder`, `common.redact.*`,
`common.action.cancel`. All are `draft`.

## Remaining for `stable`

Common list as in `flow.spec.md`, and:

- MediaViewer: pinch and pan on real touch screens (the tests cover the buttons,
  keys and double press, not pinch, wheel or drag); iOS and Android gesture feel
  and the swipe-down-to-close gesture (not built); video playback on a real file
  (stories have no network); the share sheet and gallery save go through the
  bridge in the controller.
- QrScanner: a real camera on desktop browsers and phones (the stories use a
  stand-in source); the `jsqr` fallback speed on a mid-range Android;
  `BarcodeDetector` in Chrome on Android; a controller test with the bridge; the
  permission explanation next to the OS prompt copy; torch on devices without
  one.
- PhotoRedactor: pinch, two-finger pan and the brush on real touch screens (the
  tests drive the mouse, buttons and keys); drawing by keyboard (not built);
  large photos from a phone camera on a mid-range Android (the preview canvas is
  capped at 1600 pixels on the long side); the native shells capture with a file
  input, not the bridge's camera (TODO(NAT-07a)).
