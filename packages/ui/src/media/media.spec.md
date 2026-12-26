# Media: MediaViewer, QrScanner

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

## Message keys

`common.action.share`, `common.action.save`, `common.action.zoomIn`,
`common.action.zoomOut`, `common.action.previous`, `common.action.next`,
`common.action.close`, `common.media.withheld`, `a11y.media.position`,
`a11y.media.viewer`, `common.scan.*`, `a11y.scan.viewfinder`. All are `draft`.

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
