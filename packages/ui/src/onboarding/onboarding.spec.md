# Onboarding: PermissionPrimer, EmailOtpVerification, PasskeyPrompt, SocialSignInButton

04 §5.2 (PermissionPrimer), §5.4, §5.9.16. Status: `beta`. Message keys:
`primer.*`, `onboarding.*` (all `draft`).

## PermissionPrimer

`kind` (`locationWhileUsing`, `locationRun`, `notifications`, `camera`,
`motion`, `pwaInstall`), `platform` (`ios`, `android`, `web`), `state`
(`notAsked`, `denied`, `limited`, `granted`), `onContinue`, `onOpenSettings`,
`onSkip`. `primerCopy` picks the messages (unit tested against the catalog).

- The location primer says: one While Using prompt (never Always), keep Precise
  on, sharing continues with the screen off only during runs. `locationRun` is
  the explainer with no prompt: the blue indicator and Live Activity (iOS) or
  the "Sharing location" notification (Android), stops at pauses, rest and the
  end, and closing from the app switcher stops it. The web variant names the
  browser indicator and that closing the tab stops sharing.
- `denied` and `limited` cannot be fixed by asking: they explain and offer "Open
  settings" (web: how to re-enable in the browser). `granted` says so.
- Never blocks: "Not now" is always there, with what stays off.

## EmailOtpVerification

`email`, `length`, `resendAvailableAt`, `state` (`awaiting`, `verifying`,
`wrong`, `expired`, `rateLimited`, `verified`), `attemptsLeft`, `onSubmit`,
`onResend`, `onChangeAddress`, `onOpenMail`, `resendNotice`, `fill`,
`titleHidden`. A `CodeInput` (autofill, paste), the magic-link hint, then the
actions at full width: a resend button that is off until `resendAvailableAt` on
server time and counts down in its label, "Open mail app" (native only), change
address. Full-width actions keep every label clear of the content edge. The
address is bold and wraps only after the @. `resendNotice` shows next to the
resend button in the warning tone (a rate limit; the button counts down). `fill`
puts the actions at the bottom of the height given. Errors go through live
regions, success is announced. Needs a `ClockProvider`.

## PasskeyPrompt

`mode` (`create`, `signIn`, `upgrade`), `state` (`idle`, `waiting`, `success`,
`cancelled`, `unsupported`, `error`), `onContinue`, `onUseEmail`, `onSkip`,
`fill`. `create` and `signIn` always offer "Use email code instead"; unsupported
leaves only the email route. `upgrade` is for someone already signed in: "Add a
passkey" and "Not now", never the email code (it reads as a new sign-in), and
unsupported leaves only "Continue". Cancelled is a neutral note. `fill` puts the
actions at the bottom of the height given.

## SocialSignInButton

`provider` (`apple`, `google`), `variant` (provider styles), `loading`, `error`,
`mark`, `onPress`. Labels from the catalog. Provider rules override the brand
look.

The provider's mark is the official file for the provider and `variant`, loaded
from `marks/` (below) and drawn before the label at the height of a large icon.
Until a file is added the button shows an empty dashed placeholder
(`data-placeholder`) in its place; the component never draws a logo itself.
`mark` is a snippet that replaces the file. The mark is hidden from assistive
technology: the button is named by its text. While `loading` the spinner takes
the mark's place. `SocialSignInList` lists the buttons for the current look:
Google first on Android, Apple first on iOS and web.

### Assets the product owner adds

Download the files from the providers' own kits, do not redraw or recolour them,
and add them to `packages/ui/src/onboarding/marks/` as SVG with exactly these
names. Each one is the mark for the button `variant` in its name.

| File                 | Variant   | Source and what to take                                                                                                                              |
| -------------------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apple-black.svg`    | `black`   | Apple, "Sign in with Apple" in the Human Interface Guidelines and the Apple logo from Apple's design resources: the logo for a black button (light). |
| `apple-white.svg`    | `white`   | Same kit: the logo for a white button (dark).                                                                                                        |
| `apple-outline.svg`  | `outline` | Same kit: the logo for a white button with an outline (dark).                                                                                        |
| `google-light.svg`   | `light`   | Google, "Sign in with Google" branding guidelines: the "G" logo for the light theme.                                                                 |
| `google-dark.svg`    | `dark`    | Same kit: the "G" logo for the dark theme.                                                                                                           |
| `google-neutral.svg` | `neutral` | Same kit: the "G" logo for the neutral theme.                                                                                                        |

Check each file against the guidelines of the day (minimum size, clear space,
corner radius, the wording next to the mark) and note the date and the kit
version in the commit that adds them. Both providers' rules say the button text
and the mark must not be altered. The native shells use the platform sign-in
buttons (NAT), so these files are for the web only.

Nothing else needs wiring: the button picks up `marks/<provider>-<variant>.svg`
by name as soon as the file exists.

## What remains for `stable`

All: 310% font scale, screen reader passes, greyscale and CVD review, device
checks, design sign-off, `reviewed` copy. Specific:

- SocialSignInButton: the six official files above are added. Each provider's
  exact size, colour and spacing rules need a person to check against the files.
- PermissionPrimer: illustrations per platform; the copy needs a person's review
  against the real system prompts on iOS and Android; the browser help per
  browser.
- EmailOtpVerification: autofill checked on a device; the magic-link route is
  the screen's (SCR-01).
- PasskeyPrompt: real platform sheets (SCR-01, AUTH-02).
