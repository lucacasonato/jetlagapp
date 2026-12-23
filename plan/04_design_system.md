# 04 — Design system, component inventory and component gallery

This section defines the visual language, design tokens, platform adaptation
strategy, accessibility requirements, the full component inventory, the
component gallery app and the order in which components are built. It follows
the shared brief (`plan/00_brief.md`), in particular **D11** (gallery first:
screens only compose gallery components) and the naming in **D12**.

The design system is called **Waypoint** in this document. That is only a
placeholder brand name (token prefixes `wp-`, native type names); it is not used
for packages. Packages (PLAN.md R10, 05 §12): components in **`@jetlag/ui`**
(`packages/ui`), tokens in **`@jetlag/tokens`** (`packages/tokens`), fixtures
in **`@jetlag/fixtures`** (`packages/fixtures`, generated from the
`@jetlag/rules` catalogs), gallery in **`apps/gallery`**.

### Revision 2 changes

Applies the product-owner decisions in `00_brief.md` §4 (V2-1…V2-15), which
override anything older in this file.

- **V2-11/V2-12 visual direction replaced.** The original "transit ephemera"
  look and the rule against copying official art are gone. §2.1 now writes
  down what we observed of the real *Jet Lag: The Game* branding and the
  *Hide + Seek* home game, with sources, and maps those traits to tokens:
  logo palette (navy, off-white, amber, signal red, orange), badge frames,
  hexagon emblem, tilted banner, rulebook-diagram map style, and motion
  modelled on the show's edits. Anything we couldn't verify is marked
  **"to confirm against physical game"**. Licensing open questions are removed.
  Category and card colours are provisional until they're sampled from the
  printed materials (§2.2.4–2.2.5).
- **V2-6 no string literals.** Components never contain visible text. Every
  label, a11y name and announcement arrives as a resolved message or a
  message key from the catalogs (§4.7). Gallery stories use catalog fixture
  messages, plus long, short, pseudo-localized and RTL variants.
- **V2-2 units.** `DynamicUnit` and every distance component read the unit
  system from the **game context**. Per-user unit preferences are gone
  (§5.4, §4.6).
- **V2-4 Temporal.** Timer and date components take `Temporal.Instant`,
  `Temporal.Duration` and `Temporal.ZonedDateTime`, and format them with Intl
  in the **game time zone** (§5.5, §5.9.1).
- **V2-5 offline first.** New components: `DeliveryStatus`, `OutboxSheet`,
  `SyncStatusIndicator`, `ResumableUploadProgress`, `OfflinePackProgress`,
  `StorageUsageMeter`, plus an extended `ConnectionStatusBanner`,
  `PlayerMarker` (stale) and `OfflinePackManager` (§5.3, §5.7, §5.9.12–14).
- **V2-1 authoritative map.** New components for computed answers
  (`ComputedAnswerPanel`, `AnswerExplanationVisual`, `AnswerProvenance`,
  `TricksterOverride`, `StaleLocationFlag`), the "Map rules" view
  (`MapRulesView`, `CategoryDefinitionCard`) and curation UI
  (`CurationQueueItem`, `FeatureProvenance`, `BulkActionBar`,
  `CategoryDefinitionEditor`). The "app estimate / hint" styling and the
  "agree on a POI list" components are gone (§5.6, §5.7, §5.9.4, §5.9.13–15).
- **V2-3.** `RunClock` no longer has a `hiderClockStartsAt` state. The hider
  clock always starts when seeking starts.
- **V2-7 auth.** Added `EmailOtpVerification`, `PasskeyPrompt` and
  `SocialSignInButton`. `PhoneInput` moved to "later (v2+)" (§5.2, §5.9.16).
- **V2-14/V2-15.** 05 recommends **Svelte 5 + SvelteKit 3 + Capacitor 9**
  (pending product-owner confirmation). Navigation follows 05 §1.4: native
  iOS tab bar driving the web router over one webview, web-rendered bars,
  stacks and sheets, Android predictive back from native progress events,
  native alerts/menus/share/pickers (§3.5). Gallery tooling follows 05's
  repo layout (§6.6). React Native + Expo remains a short fallback note.
- Build order, open questions and dependencies updated (§7, end of file).

---

## 0. Summary of key decisions

| # | Decision |
|---|---|
| DS1 | One design system, one component API, three **looks**: `ios`, `android`, `web`. Platform chrome (navigation, sheets, dialogs, switches, pickers, menus, toasts, type ramp, haptics, back behaviour, share) adapts per look. **Game surfaces** (cards, timers, feed rich cards, map overlays, category/card/role colours, SizePill, DynamicUnit) are brand-identical everywhere. |
| DS2 | Tokens are authored once in **W3C Design Tokens (DTCG) JSON**, built with **Style Dictionary v4+** into CSS custom properties, TypeScript, Swift and Kotlin. Native outputs are required under *both* framework options, because notifications, Live Activities, Android Live Updates and widgets are native code. |
| DS3 | Three themes: `light`, `dark` and **`sunlight`** (maximum-contrast, no translucency, heavier strokes) for outdoor use. Sunlight also activates automatically with OS "increase contrast" settings. |
| DS4 | Role colours: **Hider = logo orange** (`#F57A3C` family), **Seeker = blue** (the rulebook diagrams' "colder"/"other region" blue). Orange/blue is also the pair most robust to colour-vision deficiency. Role identity is never colour-only: every role surface also carries a role glyph and the role word. |
| DS5 | Six question category colours. They **match the physical investigation book once sampled** (to confirm). Until then, provisional hues keep the worst-case pair under simulated deuteranopia/protanopia at ΔE76 ≥ 15 and tritanopia at ≥ 10. **Icon + label are mandatory**; colour is a secondary cue. |
| DS6 | Map question graphics follow the **official rulebook diagram style**: flat fills, thick dark outline, dashed radius circle, star for the seekers, black dots for places, white uppercase labels. Previews show both outcomes in the rulebook's colours (yes/hit green, no/miss red, hotter red, colder blue, tentacle hit amber). Each outcome also has a distinct pattern and label so it survives CVD. Accumulated **elimination** stays a dark, hatched neutral mask so it reads on every basemap. |
| DS7 | Aesthetic direction (V2-11): **"Jet Lag on the table"**. Built from the real show and home-game branding: navy badge with off-white frame, amber/red/orange accent palette from the logo, hexagon emblem, a tilted amber banner for status labels, heavy uppercase display type, and the rulebook diagram language for maps. Official card art, when the product owner provides it, goes into the card `illustration` slots (licensing ignored, V2-12). §2.1 has the observations and sources. |
| DS8 | Minimum touch target **48×48 dp/pt** everywhere (exceeds WCAG 2.2 AA 2.5.8 and matches Material). Primary in-game actions **≥ 56**. Optional **Glove mode** raises everything to ≥ 64 and swaps gestures for buttons. |
| DS9 | Timers use tabular numerals, are announced to screen readers only at thresholds, and never flash faster than 1 Hz. |
| DS10 | Gallery: one **Storybook** in `apps/gallery` with Svelte CSF stories (`@storybook/svelte-vite`), the static build also loaded inside the Capacitor shells (05's recommended stack; RN fallback in §6.6). |
| DS11 | Every component has a status (`draft → beta → stable`). A screen PR may only use `beta`+ components, and a release may only ship `stable` ones. CI enforces "no raw styles in screens". |
| DS12 | **No visible string literals in components** (V2-6). Text, accessible names, announcements and placeholders come in through props or slots as resolved messages (`Msg`) or message keys. Lint blocks JSX/Svelte text nodes and string-literal `label`/`aria-*` props in `@jetlag/ui`. Story text comes from catalog fixtures (§4.7). |
| DS13 | **Units come from the game** (V2-2). `GameContext.units` drives `DynamicUnit`, distance formatters and map scale. There is no per-user override inside a game. Outside a game (map authoring) the locale picks the default. |
| DS14 | **Time is Temporal** (V2-4). Components take `Temporal.Instant` (deadlines, timestamps), `Temporal.Duration` (lengths, offsets) and `Temporal.ZonedDateTime` (schedules), and format them with `Intl` in the game's time zone. Epoch numbers are never accepted as props. |
| DS15 | **Offline is a visible state, not an error** (V2-5). Everything the user sends shows a delivery state. "Not yet delivered" is prominent when a deadline depends on it, because the server judges by receipt time (R9). |
| DS16 | **Computed answers are the default** (V2-1). Answer UIs show the server's proposed answer with an explanation visual and its map-version provenance. Overrides are possible only via Trickster or when location is missing or stale. A stale-location assertion is flagged to everyone. A Trickster override is shown only to the hider team. Seekers see "Trickster active — may be false" on every answer in the curse's window, so they can't tell which answer was the lie. |

---

## 1. Design principles

The app is used outdoors, in sunlight, while walking fast, on a crowded tram,
with one hand, often with cold fingers or gloves, under time pressure, with a
phone at 15% battery. Every principle below is a consequence of that.

1. **Glanceable first.** The answer to "what do I need to do right now?" must be
   readable in under a second at arm's length. Every in-game screen has exactly
   one dominant element (a countdown, a pending question, the hand). Hierarchy
   comes from size and weight, not from subtle grey shades that vanish in
   sunlight.
2. **Outdoor contrast.** Body text ≥ 7:1 against its surface in light and dark
   (AAA for body text, not just AA), important numerals ≥ 7:1, no information
   carried by thin hairlines or low-alpha fills. No translucent "glass" behind
   game-critical content, even on iOS where the system chrome uses Liquid
   Glass: system bars may use it, game surfaces never do.
3. **One-handed, bottom-weighted.** Primary actions live in the bottom 40% of
   the screen (thumb zone). Top-of-screen areas hold status only. Sheets open
   from the bottom. Destructive or irreversible actions are never placed
   where a thumb rests while scrolling.
4. **Big, forgiving targets.** 48 minimum, 56 for primary game actions, 8 dp
   minimum gap between adjacent targets. Hit areas extend beyond visual bounds.
   No swipe-only or long-press-only actions (each has a visible button
   alternative).
5. **Hurry-proof.** Irreversible game actions (cast curse, play Move, Veto,
   discard, mark found) use a confirm pattern that a pocket tap or a jolt on a
   bus can't trigger: **press-and-hold (600 ms) or a two-step confirm**, with
   undo where the server allows (D5 audit trail). The confirm style is a user
   setting because press-and-hold is hard for some motor impairments.
6. **Always know your role.** Hider and seeker see very different things.
   The current role is visible on every in-game screen (RoleBanner, accent
   colour, role glyph). The hider's UI additionally signals "private — not
   shown to seekers" on information that is secret (zone, station, hand).
7. **Time is a first-class citizen.** Countdowns are large, tabular, stable
   in width, and change state (not just colour) as deadlines approach. Paused
   time looks unmistakably paused.
8. **Playful, not childish. Feels like the show.** Humour lives in motion,
   banners and copy (the game *is* funny: eggs, lemons, hangman), delivered
   with the show's punchy, quick-cut energy (§2.8). No cartoon art,
   rounded-bubble fonts or confetti everywhere. Celebration is reserved for
   real moments (found, run end, winner).
9. **Clear about where a fact comes from.** The published player map is the
   referee (V2-1). There are three provenance classes, each visually distinct:
   **computed** (server-computed from map vN; solid frame plus a "Computed ·
   map vN" provenance line), **player-asserted** (photo answers, physical
   curse conditions, stale-location overrides; outlined frame plus an
   "Asserted by …" tag) and **pending delivery** (sent from this device but not
   yet received by the server; §5.9.12).
10. **Battery- and data-light.** Dark theme is a real choice for OLED battery
    savings. Animations stop when off-screen. Timers tick at 1 Hz, not per
    frame. Map tiles and media are progressive.

---

## 2. Visual language

### 2.1 Aesthetic direction: "Jet Lag on the table" (V2-11)

The app should feel like an extension of the box on the table and of the show
people watched before buying it. Licensing is ignored for now (V2-12), so we
borrow freely from the official look. This section records what we could
actually observe, with sources, then maps each trait to tokens. A designer
with the physical game in hand must close the items marked **TC** ("to
confirm against physical game") before P2 game atoms reach `beta` (§7).

#### 2.1.1 Observed traits (research log, December 2026)

| # | Source | What we observed | Status |
|---|---|---|---|
| O1 | Show logo, SVG source of the infobox logo on Wikipedia ([file page](https://en.wikipedia.org/wiki/File:Jet_Lag,_The_Game_Logo.svg), [SVG](https://upload.wikimedia.org/wikipedia/en/2/23/Jet_Lag%2C_The_Game_Logo.svg), originally from the fan wiki) | A **badge**: a dark navy rounded rectangle `#202F40` inset in an off-white `#F0F0F0` rounded-rectangle frame. "JET" and "LAG" are heavy, custom, outlined uppercase letterforms in off-white (squared J with a hooked base, A with a triangular counter). A **hexagon** emblem sits between the words: an off-white hexagon outline around a navy field with stacked curved arcs in **red `#EB3539`**, **amber `#FFBF40`** and **orange `#F57A3C`** (reads as a sunrise/globe curve, not a plane). Below right, "THE GAME" is navy lettering on an **amber band tilted ~7–8°** that breaks out of the badge. All lettering is paths; there's no font to identify. | Verified (hex values read from SVG source) |
| O2 | Official rulebook diagrams, as transcribed in this repo (`rules/images/*.png`) | Flat, saturated fills with no gradients. The map silhouette has a **thick black hand-drawn-looking outline**. Radius circles are **black dashed**, seekers are a **black star** (outline star for the thermometer end point), places are **black dots** with sentence-case labels. Titles are **bold uppercase sans in black, centred** and phrased as the question ("ARE YOU WITHIN 100 MILES OF ME"). Region labels are **white bold uppercase** on the fill. Colours, eyeballed from the PNGs: hit/yes/"potential hider area" **green ≈ `#4A8A22`**, miss/no **red ≈ `#C0393B`**, colder **blue ≈ `#3A4FC2`**, hotter red, tentacle hit region **amber ≈ `#E0A020`** with the rest of the circle blue, outside area **grey ≈ `#8C8C8C`**, water **teal ≈ `#6BC3CF`**, and the coastline diagram uses green land with dark-green/dark-red uppercase verdict labels. The typeface looks like Roboto (Bold for titles, Regular/Medium for labels). | Verified (shapes, layout); colours approximate |
| O3 | Rulebook transcription (`rules/**`, `<size-pill>` and `<dynamic-unit>` custom elements) | The printed rules mark game size with a **size pill** (small/medium/large icon) next to values, and print paired **imperial/metric** values. Cards print **all three S/M/L values** (e.g. "[S10, M20, L30]"). | Verified (structure); pill artwork **TC** |
| O4 | Nebula store listings ([base game](https://store.nebula.tv/products/hideandseek), [expansion vol. 1](https://store.nebula.tv/products/jet-lag-the-game-expansion-pack-vol-1)), as summarised in search results | Base box is small and travel-sized (about 4 × 6.25 × 2 in). It holds **125 water-resistant cards**, a **durable, travel-friendly Investigation Book**, 2 rulebooks and 6 dice. The expansion is a small card box (about 3.5 × 2.5 × 1.3 in) with 95 water-resistant cards. The store pages themselves were rate-limited (HTTP 429), so we couldn't inspect the product photos. | Verified (contents); **box art, card faces TC** |
| O5 | Wikipedia, [Jet Lag: The Game](https://en.wikipedia.org/wiki/Jet_Lag:_The_Game) | Home game released **November 2024**, metric edition **April 2025**, expansion packs **November 2025** and **November 2026**. The second expansion adds an "expert mode". The show is **self-filmed on handheld and tripod-mounted phones**, and was nominated for editing at the 13th Streamys. | Verified |
| O6 | Review, [Oak Park Talon](https://oakparktalon.org/24934/opinion/jet-lag-the-game-review/) | Describes a recognisable **"choppy" editing style that cuts between the players' points of view**, and an intimate, phone-camera feel. | Verified (one source) |
| O7 | Card faces: time bonus, powerup, curse (base + expansion) | Card colour per type, layout, typeface, illustration style, how S/M/L values and casting costs are printed, card back. | **TC**: no source with legible card photos was reachable |
| O8 | Investigation Book | Per-category colour coding, category icons, layout of the "draw N keep K" cost, the question template sentences. | **TC** |
| O9 | Show on-screen graphics: title cards, map animations, timers, card-played graphics in Hide + Seek seasons | Assumed from the logo: navy/amber/red palette, uppercase display type, tilted banners. How maps and cards appear on screen isn't verified. | **TC** (verify against episodes on Nebula/YouTube) |

What didn't work: fan wiki pages (HTTP 402), store pages (HTTP 429), eBay
(403), and there were no reachable unboxing or design reviews. The design below
is therefore anchored on O1–O3, which we verified, and leaves explicit token
slots for O7–O9.

#### 2.1.2 Design language derived from the observations

| Trait (source) | Design rule | Tokens / components |
|---|---|---|
| Navy badge with off-white frame (O1) | Brand surfaces (cards, timer hero, RoleBanner, takeovers) are **framed badges**: a coloured field inset in an off-white or navy frame of `border.frame` width (3 px at card size), with the same corner radius family as the logo (outer `radius.card`, inner `radius.card − frame`). Dark theme is **navy**, not neutral black. | `sys.surface.*` (navy dark theme), `border.frame`, `radius.card`, `Surface tone="badge"` |
| Logo accent trio: amber / red / orange (O1) | **Amber** is the brand highlight (banners, selected state, "your turn"), **signal red** is for curses and danger, **orange** is the hider. Blue (from O2) is the seeker. | `ref.jl.*` ramps (§2.2.1), `sys.brand.highlight`, `sys.role.*`, `sys.card.curse` |
| Tilted amber banner, "THE GAME" (O1) | Status labels on cards are **tilted banners** (amber band, navy uppercase text, rotated `angle.banner` = −7°) breaking out of the card frame: `ANSWERED`, `VETOED`, `RANDOMIZED`, `OVERDUE`, `CLEARED`, `COMPUTED`. They replace the old rubber stamps. Semantic tone changes the band colour (red for `OVERDUE`/`VETOED`). | `angle.banner`, `StatusBanner` (inside cards), `motion.banner.slam` |
| Hexagon emblem (O1) | **Question category icons sit in a hexagon badge**. The hexagon is the game's "token" shape, used for category badges, the hider's station marker and the app icon. Discs stay for people (avatars, player markers). | `shape.hexagon` (SVG path + CSS `clip-path`), `QuestionCategoryIcon variant="hex"` |
| Heavy custom uppercase wordmark (O1) | **Display type is heavy uppercase**: card titles, takeovers, banners and timer labels use `font.display` at weight 800–900, uppercase, tracking +2%. Body text is never uppercase. | `type.display`, `type.cardTitle`, `type.banner` (§2.3) |
| Rulebook diagrams (O2) | **Map question graphics are drawn like the rulebook**: flat fills at map-legible opacity, dark outline on the game border, dashed radius circle, black star for the seekers' ask point, black dots for features, white uppercase region labels in previews ("HIDER HERE IF YES"). The outcome palette follows the diagrams (hit/yes green, miss/no red, hotter red, colder blue, tentacle hit amber). CVD safety comes from pattern + label (yes = solid, no = 45° hatch). | `map.diagram.*` (§2.2.7), `QuestionGeometryOverlay`, `AnswerExplanationVisual` |
| Question as a title (O2) | Every question graphic and `QuestionCard` leads with the question sentence in bold uppercase, the same phrasing as the rulebook. | `QuestionCard` anatomy (§5.9.3) |
| Size pill and S/M/L triples (O3) | `SizePill` reproduces the printed pill (artwork **TC**). `SizeValue` prints all three values with the current one emphasised, as on the cards. | `SizePill`, `SizeValue` |
| Water-resistant pocket cards, travel book (O4) | Cards are compact, high-contrast and readable at arm's length. The investigation-book look (TC) styles `QuestionCatalog` like a tabbed booklet: category tabs on the edge, one page per category. | `QuestionCatalog variant="book"` |
| Self-filmed, choppy POV cuts (O5, O6) | Motion borrows the edit: **hard cuts and quick wipes** between hider and seeker perspectives (role-change takeover), banner **slam-ins** with a 1-frame overshoot, number **count-ups** for times. No floaty easing on game moments. | §2.8 signature motions |
| Card faces (O7) | Card anatomy per type is defined structurally (§5.9.5), and colour, ornament and illustration are **slots filled from TC findings**. Official illustrations, if the product owner supplies scans, go into `illustration`. | `sys.card.*` (provisional), `HiderCard.illustration` |
| Investigation book (O8) | Category colours and icons are **provisional** until sampled (§2.2.4). Once confirmed, they replace the provisional values one for one, with no API change. | `sys.cat.*` |

**Rules that stay from revision 1** because they come from outdoor use, not
from the old aesthetic: no grain or texture behind text, no translucency on
game surfaces, tabular numerals, and colour is never the only cue.

### 2.2 Colour system

Three tiers:

1. **Reference palette** (`wp.ref.*`) — raw hues and ramps, never used directly
   by components.
2. **System tokens** (`wp.sys.*`) — semantic roles (surface, text, accent, role,
   category, card type, status, map), with values per theme.
3. **Component tokens** (`wp.comp.*`) — e.g. `wp.comp.countdown.urgent.bg`;
   only created when a component needs to diverge from system tokens.

All contrast figures below were computed (WCAG 2.x relative luminance) for the
listed pairs. Colour-vision checks use Machado et al. (2009) full-severity
matrices and CIE76 ΔE. A CI script (§6.4) recomputes these on every token
change.

#### 2.2.1 Reference palette

| Ramp | 50 | 100 | 200 | 300 | 400 | 500 | 600 | 700 | 800 | 900 | 950 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| `ink` (navy neutral, from logo O1) | `#F7F8FA` | `#F0F0F0` ← logo off-white | `#E2E5EA` | `#C9CFD7` | `#AEB8C4` | `#8A96A6` | `#5B6878` | `#3C4A5C` | `#202F40` ← logo navy | `#18232F` | `#141D28` |
| `orange` (hider; logo `#F57A3C` at 400) | `#FFF4EC` | `#FFE2CF` | `#FFC4A0` | `#FF9A5C` | `#F57A3C` | `#DC6226` | `#B8481A` | `#913812` | `#6A290D` | `#451A08` | `#2C1004` |
| `amber` (brand highlight; logo `#FFBF40` at 400) | `#FFF9E8` | `#FFEFC2` | `#FFE08F` | `#FFD066` | `#FFBF40` | `#E0A020` | `#B07F00` | `#8A6100` | `#664700` | `#402C00` | `#291C00` |
| `red` (signal; logo `#EB3539` at 400) | `#FFF0F0` | `#FFD9DA` | `#FFB0B2` | `#FF7A7C` | `#EB3539` | `#D42F33` | `#C42A2E` | `#9A2024` | `#70171A` | `#470E10` | `#2E090A` |
| `blue` (seeker; rulebook "colder" blue ≈ `#3A4FC2` at 500) | `#EEF3FF` | `#D6E2FF` | `#B3C8FF` | `#8AB4FF` | `#5C7FE8` | `#3A4FC2` | `#1D4FB8` | `#173F94` | `#102E6E` | `#0A1D47` | `#06122E` |
| `green` (rulebook "yes / hit" ≈ `#4A8A22` at 500) | `#EFF8E8` | `#D5EDC4` | `#B0DC93` | `#86C65E` | `#62AA38` | `#4A8A22` | `#3F7A1E` | `#305E17` | `#224410` | `#152B0A` | `#0D1B06` |
| `indigo` (info only) | `#F0F0FF` | `#DCDDFF` | `#BDBFFF` | `#9598F5` | `#7176E6` | `#5A5ED8` | `#4B4FC9` | `#3B3E9E` | `#2B2D73` | `#1B1C48` | `#10112C` |

The `ink` ramp replaces revision 1's warm `paper`/`night` ramps, so the dark
theme is the logo's navy instead of a brown-black. Values marked ← are taken
directly from the logo SVG (O1). Ramp interpolation is provisional; the token
CI re-checks contrast whenever it changes.

Category, card-type and map reference hues are listed in their own tables
below.

#### 2.2.2 Surfaces and text (system tokens)

Light theme reads as the logo's off-white frame with navy ink. Dark theme is
the logo's navy badge. Contrast figures were computed with WCAG 2.x relative
luminance; token CI recomputes them on every change.

| Token | Light | Dark | Sunlight | Notes |
|---|---|---|---|---|
| `sys.surface.base` | `#F0F0F0` (`ink.100`, logo off-white) | `#141D28` (`ink.950`) | `#FFFFFF` | App background |
| `sys.surface.raised` | `#FFFFFF` | `#202F40` (`ink.800`, logo navy) | `#FFFFFF` | Cards, sheets |
| `sys.surface.sunken` | `#E2E5EA` | `#0E151D` | `#F2F2F2` | Wells, input backgrounds |
| `sys.surface.badge` | `#202F40` field in `#F0F0F0` frame | `#202F40` field in `#F0F0F0` frame | `#000000` field, `#FFFFFF` frame | Logo-style framed badge for hero surfaces (RunClock hero, takeovers, RoleBanner) in **all** themes |
| `sys.surface.overlay` | `#202F40` @ 56% | `#000000` @ 64% | `#000000` @ 72% | Scrims |
| `sys.surface.inverse` | `#202F40` | `#F0F0F0` | `#000000` | Toasts, tooltips |
| `sys.text.primary` | `#202F40` (11.95:1 on base, 13.6:1 on white) | `#F0F0F0` (14.9:1 on base, 11.95:1 on raised) | `#000000` | Navy ink, never pure black |
| `sys.text.secondary` | `#3C4A5C` (7.9:1) | `#AEB8C4` (8.5:1) | `#202F40` | |
| `sys.text.tertiary` | `#5B6878` (5.0:1) | `#8A96A6` (5.7:1) | `#3C4A5C` | Non-essential metadata only (timestamps) |
| `sys.text.inverse` | `#F0F0F0` | `#141D28` | `#FFFFFF` | |
| `sys.text.disabled` | `#8A96A6` | `#5B6878` | `#5B6878` | Exempt from contrast, but disabled controls also get an explanation |
| `sys.border.subtle` | `#E2E5EA` | `#18232F` | `#5B6878` | Decorative dividers |
| `sys.border.default` | `#5B6878` (5.0:1) | `#5B6878` | `#000000` | Control boundaries (WCAG 1.4.11 ≥ 3:1) |
| `sys.border.strong` | `#202F40` | `#F0F0F0` | `#000000` | Focused/selected |
| `sys.border.frame` | `#F0F0F0` 3 px (on badge) / `#202F40` 3 px (on light cards) | `#F0F0F0` 3 px | `#000000` 3 px | Card and badge frame (O1) |
| `sys.brand.highlight` | `#FFBF40` fill + `#202F40` text (8.3:1) | same | `#FFBF40` + `#000000` | Tilted banners, "your turn", selected chips |
| `sys.focus.ring` | `#1D4FB8` | `#FFBF40` | `#000000` + 2 px white halo | 3 px ring, 2 px offset (amber in dark mode reads as brand) |

#### 2.2.3 Role colours (hider / seeker)

| Token | Light | Dark | Sunlight | Use |
|---|---|---|---|---|
| `sys.role.hider.accent` | `#B8481A` (`orange.600`, 5.3:1 on white) | `#FF9A5C` (8.1:1 on `#141D28`) | `#913812` | Accent and primary button fill on hider screens, own-team markers |
| `sys.role.hider.solid` | `#F57A3C` (logo orange) with `#202F40` text (5.0:1) | same | `#F57A3C` + `#000000` | Large fills: RoleBanner, hider map zone stroke, player disc |
| `sys.role.hider.onAccent` | `#FFFFFF` | `#2C1004` | `#FFFFFF` | |
| `sys.role.hider.container` | `#FFE2CF` | `#451A08` | `#FFE2CF` | Tinted surfaces |
| `sys.role.hider.onContainer` | `#451A08` | `#FFE2CF` (12.1:1) | `#000000` | |
| `sys.role.seeker.accent` | `#1D4FB8` (`blue.600`, 7.3:1) | `#8AB4FF` (8.1:1) | `#173F94` | |
| `sys.role.seeker.solid` | `#3A4FC2` (rulebook blue) with `#FFFFFF` text (6.8:1) | same | | Large fills |
| `sys.role.seeker.onAccent` | `#FFFFFF` | `#06122E` | `#FFFFFF` | |
| `sys.role.seeker.container` | `#D6E2FF` | `#0A1D47` | `#D6E2FF` | |
| `sys.role.seeker.onContainer` | `#0A1D47` | `#D6E2FF` | `#000000` | |
| `sys.role.neutral.*` | `ink` ramp + amber highlight | `ink` ramp | | Lobby, spectators, between runs |

Orange and blue differ strongly in hue under every CVD simulation but sit
close in luminance, so in greyscale they're indistinguishable. That's why
every role surface carries a **role glyph** (hider: a hooded figure, seeker:
binoculars) and the role word. On screens a role accent **themes the app**:
`--wp-accent` is set to the current role's accent at the in-game shell level,
so primitives (Button `primary`, Switch on, tab indicator) adopt the role
colour automatically. Amber stays the brand highlight for both roles.

#### 2.2.4 Question category colours (provisional — TC O8)

The investigation book's category colour coding couldn't be verified (§2.1.1
O8). **Rule:** once a designer samples the printed book, these tokens take the
book's hues, adjusted only as far as needed to reach 4.5:1 for on-solid text.
The adjustment is recorded in the token `$description`. Until then, these
provisional values are in use (CVD-checked, revision 1):

| Category | Token base | Light solid | On-solid | Light container | Dark solid | Dark container | Glyph (in hexagon badge) | Physical book colour |
|---|---|---|---|---|---|---|---|---|
| Matching | `sys.cat.matching` | `#0B6E99` (5.7:1 white) | `#FFFFFF` | `#DCEFF8` | `#5FB3E0` | `#0B2E40` | two pins joined by `=` | TC |
| Measuring | `sys.cat.measuring` | `#2E7D32` (5.1:1) | `#FFFFFF` | `#DDF0DE` | `#6CC070` | `#12331A` | ruler with arrowheads | TC |
| Radar | `sys.cat.radar` | `#6D3FD1` (6.4:1) | `#FFFFFF` | `#E8E0FA` | `#A98BFF` | `#26184D` | concentric arcs with sweep | TC |
| Thermometer | `sys.cat.thermometer` | `#C62828` (5.6:1) | `#FFFFFF` | `#FADCDC` | `#FF7A70` | `#4A1111` | thermometer with up/down chevrons | TC |
| Photo | `sys.cat.photo` | `#AD1457` (7.0:1) | `#FFFFFF` | `#F8DCE8` | `#F06BA8` | `#45091F` | camera aperture | TC |
| Tentacle | `sys.cat.tentacle` | `#E0A100` | `#202F40` | `#FBEFC7` | `#F5C040` | `#3F2F00` | branching tentacle with suckers as dots | TC |

Provisional CVD distinctness (worst pair, CIE76): deuteranopia 15.8,
protanopia 18.9, tritanopia 10.2. If the book's real colours fail these
thresholds we still use them (matching the physical game is the product
decision), and rely on the mandatory glyph and name. The CI check downgrades
from "fail" to "warn" for tokens tagged `matchesPhysical: true`. Glyphs are
also provisional: if the book prints category icons, ours are redrawn to
match them (TC O8).

Known overlap: thermometer red sits close to `sys.status.danger` and to signal
red. Status colours always come with a status icon and never appear inside a
category band.

#### 2.2.5 Card-type colours and anatomy (provisional — TC O7)

Card faces couldn't be verified (O7). The **structure** is fixed now (§5.9.5).
The **colours** below are provisional picks from the logo palette. Each one is
replaced by the printed card's colour once sampled.

| Card type | Token | Light solid / ink | Dark solid | Frame and ornament | Type glyph | Physical card |
|---|---|---|---|---|---|---|
| Time bonus | `sys.card.timeBonus` | `#FFBF40` amber field, `#202F40` ink (8.3:1) | same (cards keep their colour in dark theme) | Off-white frame, huge minute value in display type, S/M/L triple strip at the bottom | stopwatch with `+` | TC |
| Time bonus (percentage, expansion) | `sys.card.timeBonusPct` | amber field + navy `%` hexagon | same | as above, value as `%` | stopwatch with `%` | TC |
| Powerup | `sys.card.powerup` | `#3A4FC2` field, `#FFFFFF` ink (6.8:1) | same | Off-white frame, powerup glyph in hexagon | bolt | TC |
| Curse | `sys.card.curse` | `#202F40` navy field, `#EB3539` signal-red header band with `#FFFFFF` heavy title (large text, 4.1:1), off-white body | same | Navy badge like the logo, red header band, boxed "CASTING COST" area at the bottom | curse sigil | TC |
| Time trap (expansion) | `sys.card.timeTrap` | amber field + navy station-dot band | same | Badge with station hexagon | stopwatch + station | TC |
| Nothing (expansion) | `sys.card.nothing` | `#E2E5EA` field, `#5B6878` ink | `#18232F` / `#AEB8C4` | Empty frame | empty hexagon | TC |
| Discard Me (expansion) | `sys.card.powerup` | as powerup | | | discard glyph | TC |

Cards keep the same face colours in every theme so a card looks the same on
two phones held side by side, and the same as the printed card. Only the
surrounding UI changes with the theme. In sunlight theme the frame becomes 3 px
black.

#### 2.2.6 Status (semantic) colours

| Token | Light fg / container | Dark fg / container | Icon (mandatory) |
|---|---|---|---|
| `sys.status.success` | `#3F7A1E` (5.2:1) / `#D5EDC4` | `#86C65E` / `#152B0A` | check-circle |
| `sys.status.warning` | `#8A6100` text (5.5:1) on `#FFEFC2`; solid `#FFBF40` with `#202F40` text (8.3:1) | `#FFD066` / `#402C00` | triangle-alert |
| `sys.status.danger` | `#C42A2E` (5.7:1) / `#FFD9DA`; solid `#EB3539` (large text / graphics only) | `#FF7A7C` (6.7:1) / `#470E10` | octagon-alert |
| `sys.status.info` | `#4B4FC9` (6.4:1) / `#DCDDFF` | `#9598F5` / `#1B1C48` | info-circle |
| `sys.status.paused` | `#3C4A5C` on hatched `#E2E5EA` | `#AEB8C4` on hatched `#18232F` | pause |
| `sys.status.offline` | `#3C4A5C` / `#E2E5EA` | `#AEB8C4` / `#18232F` | cloud-off |
| `sys.status.pending` | `#8A6100` text, dashed amber outline, `#FFEFC2` fill | `#FFD066` / `#402C00` | clock-arrow-up ("not yet delivered") |
| `sys.status.pendingUrgent` | solid `#EB3539` with `#FFFFFF` bold text + 2 px navy outline | solid `#EB3539` | alert + cloud-off ("NOT DELIVERED") |
| `sys.provenance.computed` | solid `#202F40` 1.5 px frame + "Computed · map vN" line | `#F0F0F0` frame | hexagon-check |
| `sys.provenance.asserted` | dashed `#5B6878` frame + "Asserted by …" tag | dashed `#AEB8C4` | hand-raised |

Info uses indigo, not blue, so it never reads as "seeker". Revision 1's
`sys.status.hint` ("app estimate") is removed (V2-1): computed answers aren't
estimates.

#### 2.2.7 Map overlay colours (rulebook diagram style)

Map overlays must work on a light basemap, a dark basemap and satellite.
**Every overlay stroke has a casing (halo)**: a 2–3 px outer stroke in
`map.casing.light` (`#FFFFFF`) on dark/satellite basemaps or
`map.casing.dark` (`#202F40`) on light basemaps. Contrast against arbitrary
imagery comes from the casing, not the hue. Question graphics follow the
rulebook diagrams (O2): flat fills, dashed black radius, black star for the
seekers, black dots for features, white uppercase labels.

| Token | Value (light basemap) | Value (dark basemap) | Rendering |
|---|---|---|---|
| `map.border.game` | `#202F40` 3 px solid (the diagram's thick black outline) | `#F0F0F0` 3 px | + casing; outside-of-border mask `#000` @ 35% |
| `map.exclusion` | `#C42A2E` 2 px + 45° hatch @ 30% | `#FF7A7C` | Excluded areas (safety) |
| `map.eliminated` | `#202F40` @ 45% + 45° hatch 1 px/8 px | `#000000` @ 60% + hatch `#FFFFFF` @ 15% | EliminationMask fill. Neutral, hue-free, accumulates across questions |
| `map.candidate` | no fill, `#202F40` 1.5 px inner edge | `#FFFFFF` edge | Remaining possible area |
| `map.diagram.yes` | `#4A8A22` fill @ 35%, solid | same | Radar hit, matching yes, measuring answer side. Label "HIDER HERE IF YES" |
| `map.diagram.no` | `#C0393B` fill @ 35% + 45° hatch | same | Radar miss, matching no. Pattern keeps it distinct for red/green CVD |
| `map.diagram.hotter` | `#C0393B` fill @ 35%, up-chevron pattern | same | Thermometer hotter side (rulebook: red) |
| `map.diagram.colder` | `#3A4FC2` fill @ 35%, down-chevron pattern | same | Thermometer colder side (rulebook: blue) |
| `map.diagram.tentacleHit` | `#E0A020` fill @ 40% | same | Tentacle region of the answered feature (rulebook: amber) |
| `map.diagram.tentacleOther` | `#3A4FC2` fill @ 25% | same | Other regions in the tentacle circle |
| `map.diagram.radius` | `#202F40` 2 px, dash 6/4 | `#F0F0F0` | Radar / tentacle circle, thermometer bisector |
| `map.diagram.askPoint` | `#202F40` filled star (end point: outline star) | `#F0F0F0` | Seekers' ask location |
| `map.diagram.feature` | `#202F40` dot 8 px, sentence-case label | `#F0F0F0` | Features used in the computation |
| `map.diagram.label` | `#FFFFFF` bold uppercase, `#202F40` halo | same | Region labels |
| `map.question.<category>` | category light solid | category dark solid | Outline/legend tint linking geometry to its question card |
| `map.zone.hider` | `#F57A3C` 3 px + fill 12% | `#FF9A5C` | **Hider client only** (D6) |
| `map.zone.revealed` | `#F57A3C` dash 4/4 | `#FF9A5C` | Move-revealed original station, end of run |
| `map.player.seeker` | `#3A4FC2` disc, white 2 px ring | `#8AB4FF`, navy ring | + heading cone @ 25% |
| `map.player.hider` | `#F57A3C` disc, navy ring | `#FF9A5C` | Only when visible per D6 |
| `map.player.self` | role solid, 4 px ring + accuracy circle @ 12% | | |
| `map.player.stale` | role solid @ 40%, dashed ring, age label chip | | Location older than threshold (§5.7) |
| `map.station.default` | white **hexagon**, `#202F40` 2 px ring | navy hexagon, `#F0F0F0` ring | Stations are hexagon tokens (O1 emblem) |
| `map.station.eliminated` | `ink.400` hollow hexagon | `ink.600` hollow | |
| `map.station.timeTrap` | amber hexagon + stopwatch glyph | | Public (D6d) |
| `map.poi` | `#202F40` glyph on white pin | `#F0F0F0` glyph on navy pin | POI category glyph |

**Difference between diagram fills and elimination.** A question's
`AnswerExplanationVisual` and its preview use the diagram palette, because
they explain one question like the rulebook does. The seekers' running
`EliminationMask` uses the neutral hatched mask, because after many questions
the coloured fills would turn into noise. Revision 1 avoided red/green
entirely. Revision 2 uses the rulebook colours to match the game (V2-11) and
pairs every outcome with a pattern and an uppercase label.

#### 2.2.8 Contrast adjustments (DS-01b, 2026-12-23)

Some values above missed their own contrast targets. The built tokens use
these instead (brand colours unchanged; ratios on the token's own container):

| Token | Theme | Old | New | Ratio |
|---|---|---|---|---|
| `status.success.fg` (`ref.green.600`) | light | `#3F7A1E` | `#3A7119` | 4.71 |
| `status.danger.fg` (`ref.red.600`) | light | `#C42A2E` | `#BD282C` | 4.62 |
| `status.pendingUrgent.solid` (`ref.red.500`) | light, dark | `#EB3539` | `#DB3135` | 4.66 with white |
| `card.nothing.ink` (`ref.ink.650`) | light | `#5B6878` | `#586575` | 4.71 |
| `border.default` (`ref.ink.550`) | dark | `#5B6878` | `#6D7A8B` | 3.89 base, 3.12 raised |
| `status.success.fg` | sunlight | inherited | `#305E17` | 6.11 |
| `status.danger.fg` | sunlight | inherited | `#9A2024` | 6.21 |
| `status.pendingUrgent.solid` | sunlight | inherited | `#9A2024` | 8.06 |
| `card.nothing.ink` | sunlight | inherited | `#3C4A5C` | 7.15 |
| `status.warning.fg`, `status.pending.fg` | sunlight | inherited | `#664700` | 7.45 |
| `status.info.fg` | sunlight | inherited | `#3B3E9E` | 6.68 |

The stated 5.5:1 for `status.warning` in light is actually 4.85:1 (passes).
The success/danger figures above were measured on white, not on their
containers.

### 2.3 Typography

**Families.**

| Role | iOS look | Android look | Web look | Fallback stack |
|---|---|---|---|---|
| UI text (`font.ui`) | SF Pro (system, `-apple-system`) | Roboto Flex / system (`Roboto`) | `system-ui` | `system-ui, -apple-system, "Segoe UI", Roboto, sans-serif` |
| Display & numerals (`font.display`) | **Archivo** (variable, wdth 62–125, wght 100–900, SIL OFL), used at 800–900 and **uppercase** for titles | Archivo | Archivo | `font.ui` |
| Diagram labels (`font.diagram`) | **Roboto** (bundled, Apache 2.0) Bold/Medium | Roboto (system) | Roboto | `font.ui` |
| Mono (`font.mono`) | SF Mono | Roboto Mono | `ui-monospace` | `ui-monospace, Menlo, monospace` |

Rationale: body and chrome use the platform font so the app feels native and
honours platform text rendering and Dynamic Type. Brand surfaces (card titles,
takeovers, banners, timers, score) use a heavy uppercase display face that
echoes the logo's custom wordmark (O1). The logo is outlined paths, so there's
no official typeface to adopt. Archivo was chosen because its `wdth` axis fits
long German card titles and condensed tabular numerals in narrow space. **TC
O7:** if the printed cards use an identifiable typeface (or one close to it),
`font.display` switches to that face or its closest open equivalent. Map
diagram labels use Roboto because the rulebook diagrams appear to (O2), so
in-app explanation visuals look like the rulebook's. Fonts are bundled and
subset per script (Latin, Latin-ext, Cyrillic, Greek). CJK, Arabic and Hebrew
fall back to the system font, and uppercase transforms are skipped for
scripts without case.

**Numerals.** All numbers that change in place use `font-variant-numeric:
tabular-nums` (web), `.monospacedDigit()` (SwiftUI) or
`fontFeatureSettings = "tnum"` (Compose). Timers additionally use
`slashed-zero` off and lining figures. The colon in `12:04` is optically
raised (`case` feature or a custom glyph substitution) and kept at fixed width.

**Semantic type ramp.** Components reference semantic roles, never sizes. Each
role maps to a platform text style so Dynamic Type / font scale work
natively. Sizes in pt (iOS) / sp (Android) / px at 100% (web, `rem`-based).

| Role token | Family | iOS (text style, size/leading, weight) | Android (M3 role, size/line, weight) | Web (size/line, weight) |
|---|---|---|---|---|
| `type.display` | display, wdth 75, uppercase | Large Title base 34/41, 800 | displaySmall 36/44, 800 | 36/44, 800 |
| `type.title1` | ui | Title 1 28/34, 700 | headlineMedium 28/36, 600 | 28/36, 700 |
| `type.title2` | ui | Title 2 22/28, 700 | headlineSmall 24/32, 600 | 22/28, 700 |
| `type.title3` | ui | Title 3 20/25, 600 | titleLarge 22/28, 500 | 20/26, 600 |
| `type.headline` | ui | Headline 17/22, 600 | titleMedium 16/24, 600 | 17/24, 600 |
| `type.body` | ui | Body 17/22, 400 | bodyLarge 16/24, 400 | 17/24, 400 |
| `type.bodyStrong` | ui | Body 17/22, 600 | bodyLarge 16/24, 600 | 17/24, 600 |
| `type.callout` | ui | Callout 16/21, 400 | bodyMedium 14/20 → **raised to 15/20** | 15/22 |
| `type.footnote` | ui | Footnote 13/18 | bodySmall 12/16 → **raised to 13/18** | 13/18 |
| `type.caption` | ui | Caption 1 12/16 | labelSmall 11/16 → **12/16** | 12/16 |
| `type.label` | ui | Subheadline 15/20, 600 | labelLarge 14/20, 600 | 15/20, 600 |
| `type.button` | ui | Body 17, 600 | labelLarge 14 → **16**, 600 | 16, 600 |
| `type.cardTitle` | display, wdth 80, uppercase, +2% tracking | 22/26, 800 (scales with Title 2) | 22/26, 800 | 22/26, 800 |
| `type.banner` | display, wdth 75, uppercase, +4% tracking | 15/18, 900 | 15/18, 900 | 15/18, 900 |
| `type.diagramTitle` | diagram, uppercase | 17/22, 700 | 16/22, 700 | 17/22, 700 |
| `type.diagramLabel` | diagram, uppercase | 13/16, 700 | 13/16, 700 | 13/16, 700 |
| `type.cardBody` | ui | Callout 16/21 | 15/21 | 15/22 |
| `type.timer.xl` | display, wdth 70, tnum | 72/72, 800 (scales with Large Title, capped 120) | 72 | 72 |
| `type.timer.l` | display, tnum | 48/52, 800 | 48 | 48 |
| `type.timer.m` | display, tnum | 28/32, 700 | 28 | 28 |
| `type.timer.s` | display, tnum | 17/22, 700 | 16 | 17 |
| `type.code` | mono | 20/24, 600, letter-spacing 0.15em | 20 | 20 |

Small-size floors are raised above Material defaults (nothing below 12; body
copy never below 15) because of outdoor reading.

Text never truncates mid-word in game content: card titles auto-shrink along
the `wdth` axis (to 62) before wrapping, then wrap with `hyphens: auto`
(`lang` set) and `overflow-wrap: anywhere` as last resort. Truncation with
ellipsis is allowed only for user-generated names in lists, and the full text
is always available (tooltip/long press/accessible name).

### 2.4 Spacing, sizing and layout

4-point base grid.

| Token | Value | Typical use |
|---|---|---|
| `space.0` | 0 | |
| `space.050` | 2 | Hairline adjustments, icon nudges |
| `space.100` | 4 | Icon–label gap in chips |
| `space.200` | 8 | Gap between adjacent targets (minimum) |
| `space.300` | 12 | Inner padding of compact components |
| `space.400` | 16 | Screen side gutter (phones), card padding |
| `space.500` | 20 | iOS inset-grouped list margin |
| `space.600` | 24 | Section spacing, sheet padding |
| `space.800` | 32 | Large section breaks |
| `space.1000` | 40 | |
| `space.1200` | 48 | |
| `space.1600` | 64 | Empty-state illustration spacing |

| Size token | Default | Glove mode | Use |
|---|---|---|---|
| `size.target.min` | 48 | 64 | Every interactive element's hit area |
| `size.target.primary` | 56 | 72 | Primary game actions (Answer, Cast, Ask) |
| `size.target.hero` | 72 | 88 | AnswerControls yes/no buttons, hold-to-confirm |
| `size.icon.sm` / `md` / `lg` / `xl` | 16 / 24 / 32 / 48 | 20 / 28 / 36 / 56 | |
| `size.avatar.xs…xl` | 20 / 28 / 40 / 56 / 96 | | |
| `layout.gutter` | 16 (compact), 24 (medium), 32 (expanded) | | Window size classes |
| `layout.maxContent` | 640 (reading), 960 (two-pane) | | Web/tablet |

**Window size classes** follow Material's (compact < 600, medium 600–839,
expanded ≥ 840 dp). iPad and desktop web get the two-pane layouts (feed +
map side by side) defined in `03_app_layout_and_flows.md`.

### 2.5 Shape (radii)

| Token | iOS look | Android look | Web look |
|---|---|---|---|
| `radius.xs` | 4 | 4 | 4 |
| `radius.sm` | 8 | 8 | 6 |
| `radius.md` | 12 | 12 | 10 |
| `radius.lg` | 16 (continuous) | 16 | 14 |
| `radius.xl` | 26 (sheets, continuous) | 28 (M3 extra-large) | 20 |
| `radius.card` | 20 continuous | 20 | 18 |
| `radius.pill` | 9999 | 9999 | 9999 |
| `radius.button` | pill (iOS 26 capsule buttons) | pill, morphs to `radius.md` on press (M3 Expressive shape morph) | `radius.md` |

iOS uses continuous ("squircle") corners: native via `RoundedRectangle(style:
.continuous)`, web via `corner-shape: squircle` where supported (progressive
enhancement, Chromium only today) with a plain radius fallback.

**Brand shape tokens (O1):**

| Token | Value | Use |
|---|---|---|
| `shape.badge` | outer `radius.card`, inner `radius.card − border.frame`, 3 px off-white or navy frame | Game cards, RunClock hero, takeovers, RoleBanner: the logo badge |
| `shape.hexagon` | flat-top regular hexagon (SVG path; CSS `clip-path: polygon(25% 0,75% 0,100% 50%,75% 100%,25% 100%,0 50%)`) | Category badges, station markers, `%`/count tokens on cards, app icon |
| `shape.banner` | `radius.xs` rectangle, rotated `angle.banner` | Status banners on cards (`ANSWERED`, `VETOED`…) |
| `angle.banner` | −7° (logo band is ~7–8°; direction TC O1/O9) | Banners; mirrored (+7°) in RTL |
| `border.frame` | 3 px (card), 2 px (chip), 4 px (takeover) | Frame width |

Game cards no longer use revision 1's ticket notch or perforation masks.

### 2.6 Elevation

| Token | Web/Android shadow (light) | Dark theme | iOS look | Use |
|---|---|---|---|---|
| `elevation.0` | none | none | none | Flat content |
| `elevation.1` | `0 1px 2px rgb(27 26 23 / .12)` | surface tint +4% | hairline border | Cards in lists |
| `elevation.2` | `0 2px 6px rgb(27 26 23 / .14), 0 1px 2px rgb(27 26 23 / .10)` | +6% | soft shadow | Raised cards, FAB |
| `elevation.3` | `0 6px 16px rgb(27 26 23 / .16)` | +8% | system material (sheets only) | Sheets, menus |
| `elevation.4` | `0 12px 32px rgb(27 26 23 / .22)` | +11% | | Dialogs, drawn cards in DrawKeepPicker |
| `elevation.card.lift` | `0 18px 40px rgb(27 26 23 / .28)` | | | Selected / dragged card |

Dark theme expresses elevation by lighter surfaces (tonal), since shadows are
invisible on near-black. Sunlight theme replaces all shadows with a 2 px
`#000` border.

### 2.7 Iconography

Two icon families:

1. **UI icons** — generic chrome and actions. Base set: **Lucide** (ISC
   licence) or **Phosphor** (MIT), 24 grid, 2 px stroke, round caps. About 15
   *platform-sensitive* glyphs get per-look alternates drawn to match the
   platform idiom: `back` (iOS chevron vs Android arrow), `share` (iOS box-up
   vs Android nodes), `more` (horizontal vs vertical dots), `close`,
   `add`, `settings`, `search`, `edit`, `delete`, `copy`, `external`,
   `menu`. We don't ship SF Symbols or Material Symbols inside the web
   layer, for licence and consistency reasons. Where a component is real native
   UI (bridge-presented menus/alerts, notifications, Live Activities) it uses the
   platform's own symbols (SF Symbols / Material Symbols).
2. **Game icons** — custom-drawn, brand-consistent, same on all platforms:

| Group | Icons |
|---|---|
| Question categories | matching, measuring, radar, thermometer, photo, tentacle (+ "all categories"). Rendered inside `shape.hexagon` badges. **TC O8:** redraw to match the investigation book's icons if it has them |
| Card types | timeBonus, timeBonusPct, powerup, curse, timeTrap, nothing |
| Powerups | veto, randomize, discardDraw, drawExpand, duplicate, move, discardMe |
| Answers | yes, no, closer, further, hotter, colder, photo, cannotAnswer, notWithinReach, null |
| Provenance & sync | computed (hexagon-check), asserted (hand-raised), mapVersion, staleLocation, trickster (hider-only), pendingDelivery (clock-arrow-up), delivered, failed, offline, syncing, offlinePack |
| Diagram marks | askPoint (filled star), askPointEnd (outline star), feature (dot), radius (dashed circle). Match the rulebook diagrams (O2) |
| Roles & game | hider, seeker, team, found, endGame, hidingPeriod, zone, station, pause, rest/gameDay, dice, coin, deck, hand, discardPile |
| Map POIs (aligned with question catalog) | commercialAirport, railStation, highSpeedRail, transitLine, metroLine, adminDivision, border, internationalBorder, mountain, landmass, park, bodyOfWater, coastline, seaLevel, amusementPark, zoo, aquarium, golfCourse, museum, movieTheater, hospital, library, consulate, street |
| Sizes | small, medium, large (used inside SizePill) |

Specs: 24 grid with 2 px live area, two weights (`outline` default, `filled`
for selected/active), optical sizes at 16 and 32 for the category and card
glyphs (simplified detail at 16). Authored as SVG, built into a sprite (web),
an SVG/vector asset catalogue (iOS, as SF-Symbols-compatible custom symbols
so they scale with Dynamic Type) and Android Vector Drawables. Directional
icons (`back`, `forward`, `reply`, `send`, thermometer arrows when shown in
lists) mirror in RTL. Clocks, map, dice, category glyphs never mirror.

### 2.8 Motion

| Token | Value | Use |
|---|---|---|
| `motion.duration.instant` | 0 ms | Reduced-motion replacement |
| `motion.duration.fast` | 120 ms | State layer, press, toggle |
| `motion.duration.base` | 200 ms | Fades, small moves |
| `motion.duration.slow` | 320 ms | Sheets, page transitions (web look) |
| `motion.duration.deliberate` | 480 ms | Card flip |
| `motion.easing.standard` | `cubic-bezier(0.2, 0, 0, 1)` | |
| `motion.easing.emphasized` | `cubic-bezier(0.3, 0, 0, 1)` | |
| `motion.easing.exit` | `cubic-bezier(0.3, 0, 1, 1)` | |
| `motion.spring.default` | stiffness 380, damping 30, mass 1 | iOS look, M3 Expressive "default spatial" equivalent |
| `motion.spring.bouncy` | stiffness 500, damping 22 | Card landing, banner, celebration |
| `motion.spring.gentle` | stiffness 200, damping 26 | Sheets |
| `motion.cut` | 0 ms swap + 80 ms 2-colour wipe (`brand.highlight` → target) | "Jump cut" between perspectives (O6) |
| `motion.banner.slam` | scale 1.25 → 1, rotate 0 → `angle.banner`, 160 ms, `easing.emphasized`, 1-frame overshoot | Status banners and title cards |
| `motion.countUp` | numerals roll up over 600–900 ms, ease-out, tabular | Score, time bonus totals, Time Trap value |

Platform navigation transitions are owned by the look: iOS push/slide with
interactive edge-swipe, Android shared-axis/predictive-back preview, web
cross-fade + 8 px slide (View Transitions API when available).

**Signature game motions** (all have a reduced-motion variant, §4.4):

| Motion | Description | Reduced motion |
|---|---|---|
| Card draw | N cards fly from the deck stack into a fan (staggered 60 ms), land face-down with `spring.bouncy`, then flip one by one (rotateY 180°, `deliberate`). Tap a card to lift it (`elevation.card.lift`, −12 px). | Cards appear face-up in place with a 120 ms fade |
| Keep / discard | Kept cards slide into the HandTray. Discarded cards slide and shrink into the discard pile icon. | Fade + list reorder |
| Curse cast | Curse card slams into the feed with a slight rotation, red header band wipes in left to right (`motion.cut`), `CURSED` banner slams (`motion.banner.slam`) | Static appearance + haptic |
| Curse received (seekers) | Show-style title card: full-width navy badge drops in with the curse name in heavy uppercase on the red band, 1 s shake of the sigil (not the screen) | Static banner |
| Status banner | Tilted amber banner slams onto the card (`ANSWERED`, `VETOED`, `RANDOMIZED`, `OVERDUE`, `CLEARED`) | Banner appears |
| Role change ("You're hiding now") | Show-style **POV jump cut**: hard cut to a full-screen navy badge with the role word in display type, amber band slam, then cut to the new home screen. No slow cross-fades | Single cross-fade 120 ms |
| Computed answer reveal (hider) | Diagram regions fill in like the rulebook graphic (yes/no side wipes from the ask point), then the proposed answer banner slams | Final state shown |
| Countdown urgency | `urgent`: numerals pulse in weight (700 ↔ 800) at 1 Hz. `critical`: background flashes container ↔ solid at 1 Hz (never faster, WCAG 2.3.1) | Static colour/weight change, no pulse |
| RunClock | Plain tabular digits. Run-end total uses `motion.countUp` | Plain digit change |
| Dice / coin | 3D tumble 700 ms, result settles with bounce | Result fades in, no tumble |
| Found / run end | Title card ("FOUND") badge slam, then breakdown rows cut in one by one with `motion.countUp`. Confetti-free | Final number shown |
| Map elimination | New eliminated area fades in over 400 ms with hatch sweeping in | Instant |
| Delivery confirmed | Pending clock glyph flips to a check, amber outline collapses (200 ms) | Icon swap |

Motion inspiration (O5, O6, TC O9): the show is cut fast between phone-camera
perspectives, so game transitions are **cuts and slams, not drifts**. Exact
title-card and on-screen graphic treatments (how the show presents cards,
timers and maps) are TC O9. When confirmed, the `motion.cut`/`banner.slam`
tokens are tuned to match, without API change.

### 2.9 Haptics

Semantic haptic tokens map to platform primitives. Haptics are never the only
cue, are user-toggleable, and are suppressed during pause/rest.

| Token | iOS (UIKit / SwiftUI `sensoryFeedback`) | Android (`HapticFeedbackConstants` / `VibrationEffect`) | Web (`navigator.vibrate`, Android browsers only) | Events |
|---|---|---|---|---|
| `haptic.selection` | `.selection` | `SEGMENT_TICK` / `CLOCK_TICK` | — | Segmented control, picker, card select |
| `haptic.tap.light` | impact `.light` | `CONTEXT_CLICK` | — | Secondary buttons (off by default) |
| `haptic.tap.confirm` | impact `.medium` | `CONFIRM` | `[15]` | Primary action committed, answer sent |
| `haptic.hold.progress` | `.impact(weight: .light)` ticks at 25/50/75% | `SEGMENT_FREQUENT_TICK` | — | Hold-to-confirm |
| `haptic.success` | notification `.success` | `CONFIRM` | `[20, 40, 20]` | Curse cleared, question answered |
| `haptic.warning` | notification `.warning` | `GESTURE_THRESHOLD_ACTIVATE` | `[40, 60, 40]` | Deadline at warning threshold |
| `haptic.error` | notification `.error` | `REJECT` | `[60, 40, 60]` | Rejected intent, deadline passed |
| `haptic.incoming.question` | custom Core Haptics pattern "knock-knock" | `VibrationEffect.Composition` (2 × `PRIMITIVE_CLICK`) | `[30, 80, 30]` | New question (hider) |
| `haptic.incoming.curse` | custom pattern "thud + rumble" | composition `PRIMITIVE_THUD` + `PRIMITIVE_LOW_TICK` × 3 | `[80, 50, 120]` | Curse received (seekers) |
| `haptic.cardFlip` | impact `.soft` | `PRIMITIVE_TICK` | — | Each card flip |
| `haptic.dice` | rattling transient pattern | composition of low ticks | `[10,30,10,30,10]` | Dice roll |

On native, haptics always go through native code: the Capacitor bridge
(`haptics.play(token)`; the webview's `navigator.vibrate` is unavailable on
iOS). (RN fallback: `expo-haptics` plus a small custom module; same tokens.)

### 2.10 Sound

Sound is **off by default** in-app (people play in public). Notification
sounds are on (OS-controlled). All sounds are original, short (< 1.2 s),
loudness-normalised to −16 LUFS, and never the only cue.

| Token | Character | Event |
|---|---|---|
| `sound.question.incoming` | Two-note station chime | New question (hider) — also notification sound |
| `sound.answer.incoming` | Single soft chime | Answer received (seekers) |
| `sound.curse.incoming` | Low brass stab | Curse cast on seekers |
| `sound.deadline.warning` | Ticking pair | Warning threshold |
| `sound.deadline.expired` | Buzzer, soft | Deadline passed |
| `sound.card.draw` | Paper shuffle | Draw |
| `sound.found` | Arrival jingle | Hider found, run end |
| `sound.gameDay.start` | Departure whistle | Game day starts / resumes |

iOS honours the ring/silent switch (`AVAudioSession.ambient`). Android honours
the media/notification stream. Web plays only after user interaction.

### 2.11 Themes and modes

| Mode | Trigger |
|---|---|
| `light` / `dark` | OS setting by default (`prefers-color-scheme`, `UITraitCollection`, `isSystemInDarkTheme`), overridable per user |
| `sunlight` | User toggle (quick-access in the in-game overflow menu), auto when OS "increase contrast" is on (`prefers-contrast: more`, `accessibilityContrast == .high`, Android high-contrast text) |
| `role` | `hider` / `seeker` / `neutral` — sets `--wp-accent*` and role surfaces. Not a colour theme of its own, an overlay on any theme |
| `look` | `ios` / `android` / `web` — see §3 |
| `density` | `default` / `glove` |
| `motion` | `full` / `reduced` (OS setting + override) |
| `dir` | `ltr` / `rtl` from locale |

Map basemap follows the theme (light basemap in light/sunlight, dark basemap in
dark), with a user override including satellite.

### 2.12 Token format and pipeline

Tokens live in `packages/tokens/src/**/*.tokens.json` (`@jetlag/tokens`) in **DTCG
format** (`$value`, `$type`, `$description`, aliases with `{…}`, theme
variance via separate files merged per theme, or via `$extensions.modes`).
Style Dictionary v4+ (DTCG-native) builds:

| Output | Consumer |
|---|---|
| `tokens.css` — `:root` custom properties for light, `[data-theme="dark"]`, `[data-theme="sunlight"]`, `[data-look="ios"]` etc., plus `@media (prefers-color-scheme: dark)` defaults | Svelte components in the web app and the Capacitor shells (05's recommended stack) |
| `tokens.ts` — typed object with per-theme values | JS components, map style generator, tests |
| `WaypointTokens.swift` — `Color` / `UIColor` dynamic providers, `Font` helpers, spacing constants | iOS shell, Live Activities, widgets, notification content extensions |
| `WaypointTokens.kt` — Compose `ColorScheme` + `WaypointColors` CompositionLocal, `Dp` constants; `values/colors.xml` + `values-night/colors.xml` | Android shell, Live Updates/notifications, widgets (Glance) |
| `map-style.json` fragments | MapLibre style layers for overlays (§5.7) |
| `tokens.docs.json` | Gallery token pages |

Example (excerpt):

```json
{
  "wp": {
    "ref": {
      "orange": {
        "600": { "$type": "color", "$value": "#B8481A" },
        "400": { "$type": "color", "$value": "#F57A3C", "$description": "Logo orange (O1)" },
        "300": { "$type": "color", "$value": "#FF9A5C" }
      },
      "blue": {
        "600": { "$type": "color", "$value": "#1D4FB8" },
        "300": { "$type": "color", "$value": "#8AB4FF" }
      }
    },
    "sys": {
      "role": {
        "hider": {
          "accent": {
            "$type": "color",
            "$value": "{wp.ref.orange.600}",
            "$description": "Hider accent. Always paired with the hider glyph.",
            "$extensions": {
              "app.jetlag.modes": {
                "dark": "{wp.ref.orange.300}",
                "sunlight": "{wp.ref.orange.700}"
              }
            }
          }
        }
      },
      "cat": {
        "radar": {
          "solid": { "$type": "color", "$value": "#6D3FD1",
            "$description": "Provisional; replace with investigation-book colour (TC O8)",
            "$extensions": { "app.jetlag.modes": { "dark": "#A98BFF" },
                             "app.jetlag.matchesPhysical": false } },
          "onSolid": { "$type": "color", "$value": "#FFFFFF" }
        }
      }
    },
    "motion": {
      "duration": { "deliberate": { "$type": "duration", "$value": { "value": 480, "unit": "ms" } } },
      "easing": { "standard": { "$type": "cubicBezier", "$value": [0.2, 0, 0, 1] } }
    },
    "comp": {
      "countdown": {
        "urgent": {
          "bg": { "$type": "color", "$value": "{wp.sys.status.danger.container}" },
          "fg": { "$type": "color", "$value": "{wp.sys.status.danger.fg}" }
        }
      }
    }
  }
}
```

CSS output naming: `--wp-sys-role-hider-accent`, `--wp-sys-cat-radar-solid`,
`--wp-space-400`, `--wp-type-timer-xl-size`. Swift: `WP.Sys.Role.Hider.accent`.
Kotlin: `WaypointTheme.colors.role.hider.accent`.

Token linting in CI: every `sys.text.*`/`on*` pair is checked against its
surface for ≥ 4.5:1 (body) / 3:1 (large, graphics); category and role sets
are checked for CVD distinctness; no `comp.*` token may reference `ref.*`
directly.

---

## 3. Platform adaptation strategy

### 3.1 Model

A single **look** context (`ios` | `android` | `web`) is resolved at app start:

| Runtime | Default look |
|---|---|
| iOS app (Capacitor shell) | `ios` |
| Android app | `android` |
| Web on iOS/iPadOS Safari | `ios` (installed PWA and browser) |
| Web on Android | `android` |
| Web on desktop | `web` (neutral, pointer-optimised, hover states, keyboard shortcuts) |

Look is overridable in the gallery and a hidden developer setting. Components
read it from context; **the component API never changes by look** — only the
rendering does. Props that only make sense on one platform (e.g. iOS sheet
detents) are expressed semantically (`size="medium" | "large" | "fit"`) and
each look maps them.

Three implementation levels, cheapest first:

1. **Token variance** — same structure, different token values per look (radii,
   type ramp, durations, button shape). Covers ~70% of differences.
2. **Style variant** — same structure, a look-specific style block (e.g.
   Android outlined text field vs iOS rounded field).
3. **Structural variant** — a different internal component (iOS action sheet
   vs Android bottom sheet menu, native date picker vs web picker). Implemented
   as `Component.ios.*`, `Component.android.*`, `Component.web.*` files behind
   one public `Component` export (a tiny `byLook()` switch picks the internal
   Svelte implementation).
4. **Native escape hatch** — real OS UI through the Capacitor bridge
   (`@jetlag/bridge`, 05 §1.7): alerts, menus, share sheet, date/time picker, permission
   prompts, haptics, photo/camera picker, notifications, Live Activities.

### 3.2 What adapts vs what stays brand-consistent

| Area | iOS look | Android look | Web look (desktop) | Level |
|---|---|---|---|---|
| App navigation container | Bottom **TabBar** (floating, iOS 26 style, minimises on scroll), NavigationBar with large title collapsing to inline | M3 **NavigationBar** (bottom) + TopAppBar (small/medium); NavigationRail at medium width | **Sidebar** + top bar; bottom TabBar on narrow windows | Structural |
| Back | Edge-swipe back, chevron + previous title | System back / predictive back gesture with preview; arrow icon in TopAppBar | Browser history (every sheet/dialog/route pushes a history entry so browser back closes it) | Structural + behaviour |
| Sheets | Inset sheet with grabber, detents (medium/large), system material background on non-game sheets | M3 modal bottom sheet with drag handle, scrim, full-screen on expand | Bottom sheet below 600 px wide, side panel/centred dialog above | Structural |
| Dialogs / alerts | Centred alert, title + message, buttons stacked or side by side, destructive in red, bold default | M3 dialog, left-aligned title, text buttons bottom-right, optional icon | `<dialog>`-based modal, Escape closes, focus trap | Structural |
| Action menus | Context menu / action sheet | Dropdown menu or bottom-sheet menu | Popover menu, keyboard navigable | Structural |
| Buttons | Capsule shapes, `filled` / `tinted` / `gray` / `plain`, no uppercase | M3 Expressive: filled / tonal / outlined / text / elevated, shape morph on press, button groups | Filled / secondary / ghost, hover + focus-visible states | Token + style |
| Switch | iOS switch (51×31, green-free: on colour = role accent) | M3 switch with thumb icon (check) | Switch styled like Android minus ripple, `role="switch"` | Style |
| Checkbox / radio | iOS uses checkmark rows in lists (no boxes) | M3 checkbox/radio | Box/radio | Structural |
| Segmented control | iOS segmented control | M3 segmented buttons | Segmented buttons | Style |
| Text fields | Rounded filled field, clear button, label above | M3 outlined field, floating label, supporting text | Outlined, label above | Style |
| Date/time pickers (game day scheduling) | Native `UIDatePicker` (compact → wheels/calendar) via bridge/native | M3 date & time pickers (native) | `<input type="datetime-local">` progressive, custom calendar fallback | Native escape hatch |
| Toast / transient feedback | No Android-style toasts: top "HUD" banner that slides down from under the Dynamic Island area | M3 Snackbar, bottom, above nav bar, optional action | Toast bottom-left (desktop) / bottom (mobile) | Structural |
| Progress | iOS spinner (`UIActivityIndicator` look), linear progress bar | M3 Expressive loading indicator (shape-morphing) and wavy linear/circular progress | Circular spinner | Style |
| Pull to refresh | iOS rubber-band spinner | M3 pull-to-refresh indicator | None (refresh button) | Structural |
| Lists | Inset-grouped lists, chevron disclosure, swipe actions with visible alternatives | M3 lists, full-bleed, trailing icons | Hoverable rows | Style |
| Typography | SF Pro, iOS text styles, Dynamic Type | Roboto, M3 roles, font scale | system-ui | Token |
| Icons (chrome) | iOS-idiom alternates | Android-idiom alternates | Neutral | Token (icon map) |
| Haptics | Core Haptics/UIFeedbackGenerator | VibrationEffect | Mostly none | Native |
| Share | `UIActivityViewController` | Android Sharesheet | Web Share API, fallback copy-link popover | Native |
| Permissions | PermissionPrimer then system prompt; Settings deep link. Location is one *When In Use* prompt; background sharing during runs is explained, not prompted (blue indicator + run Live Activity, 05 §8.1) | Same; Android 13+ notification runtime permission; while-in-use location only, the foreground-service notification is explained (no background-location step) | Primer then browser prompt; "how to re-enable" help per browser | Structural copy |
| Keyboard | Return key "Send", interactive dismiss | IME action send, `adjustResize` | Enter sends, Shift+Enter newline, shortcuts | Behaviour |
| Safe areas / status bar | Dynamic Island, home indicator | Edge-to-edge (Android 15+ enforced), gesture nav insets | n/a | Token (insets) |
| Lock-screen surfaces | **Live Activity** + Dynamic Island for run clock, question deadline, curse timer | **Live Update** (progress-centric ongoing notification) with chronometer | Web Push notifications only | Native-only components |

**Brand-consistent everywhere (no look variance beyond fonts for body text):**
HiderCard, QuestionCard, CurseCard, DrawKeepPicker, HandTray, Countdown,
RunClock, GameDayTimer, ScoreBoard, RunSummary, SizePill, DynamicUnit,
QuestionCategoryIcon, RoleBanner, TeamBadge, feed rich cards, AnswerControls,
DiceRoller, CoinFlip, all map components and overlays, InviteQR,
UnlockChallenge visuals. These are the game, and players on mixed phones
should see the same card when they point at each other's screens.

Mixed components: feed **text bubbles** follow platform messaging conventions
(iOS: tail, right-aligned own messages, blue-free — own messages use role
container; Android: rounded without tail) but rich cards inside the feed are
brand-consistent.

### 3.3 How a component exposes platform variants

```ts
// Shared, framework-neutral component spec (generated into docs + types)
interface ButtonProps {
  variant: 'primary' | 'secondary' | 'tertiary' | 'destructive' | 'ghost';
  size?: 'md' | 'lg' | 'hero';         // hero = size.target.hero
  label: Msg;                          // catalog message, never a raw string (§4.7)
  icon?: IconName; iconPosition?: 'start' | 'end';
  loading?: boolean; disabled?: boolean;
  disabledReason?: Msg;                // announced + shown as tooltip/supporting text
  confirm?: 'none' | 'hold' | 'twoStep'; // honours user confirm preference when 'auto'
  look?: Look;                         // gallery/testing override only; lint forbids in screens
  onPress(): void;
}
```

Each component's spec file (`button.spec.md` + `button.contract.ts`) lists
per-look mappings:

| Variant | iOS | Android | Web |
|---|---|---|---|
| primary | `filled` capsule, role accent | M3 filled, role accent | filled |
| secondary | `tinted` | M3 tonal | outlined |
| tertiary | `plain` | M3 text | ghost |
| destructive | `filled` red / plain red in alerts | filled error | filled danger |

### 3.4 How the gallery shows variants

Every component story page has a **Platform triptych** view: three device
frames side by side (iPhone, Pixel, desktop browser frame) each wrapped in its
own `LookProvider`, sharing the same args, so a control change updates all
three at once. Toolbar toggles apply to all frames: theme
(light/dark/sunlight), role (hider/seeker/neutral), density (default/glove),
direction (LTR/RTL), locale (en, de, ar, ja, pseudo), font scale (100, 135,
200, 310%), reduced motion, CVD simulation, **message length** (catalog /
short / long / pseudo; §4.7), **units** (game metric / imperial; sets
`GameContext.units`), **game time zone**, **connectivity** (online / flaky /
offline, which drives the sync-state components) and **nav chrome** (iOS
native tab bar simulation / web; §3.5). A "Look: single" mode renders one frame at full size for
interaction testing.

### 3.5 Navigation containers per platform (V2-14, matches 05 §1.4)

05 recommends **Svelte 5 + SvelteKit 3 (SPA) + Capacitor 9** (05 §1.3,
pending product-owner confirmation) with a **single webview** (one GL
context, one app state, one router). Navigation is hosted as in 05 §1.4:

| Element | iOS | Android | Web |
|---|---|---|---|
| Root tabs and in-game tabs | **Native `UITabBar`** (Liquid Glass on iOS 26+) overlaid on the single `WKWebView`, owned by the `NavChrome` plugin and **driven by the web router** (`nav.setTabs`, `nav.select`, badges, tab-set switch on entering/leaving a game). Tab taps go to the router; re-tap scrolls to top / pops to root | **Web-rendered** Material 3 `NavigationBar`, edge-to-edge, insets from Capacitor 9 `insetsHandling` via `env(safe-area-inset-*)` | Bottom tabs on narrow viewports; `NavigationRail`/`Sidebar` at ≥ 840 px |
| Top bars, large titles | Web-rendered, iOS look (large title collapsing into inline title, blurred material, back chevron with previous title) | Web-rendered Material 3 top app bar (small/medium/large, collapse on scroll) | Web look |
| Stack push/pop | Web transitions (View Transitions API, `transform`/`opacity` only) with an **interactive edge-swipe-back** gesture | Web transitions; **predictive back**: the shell's `OnBackAnimationCallback` forwards `progress`/`swipeEdge`/commit/cancel to the router, which scrubs a web-rendered preview; 3-button back maps to router back | Browser history |
| Content sheets (status, answer, outbox) | Web-rendered sheets with detents (they overlay the GL map) | Same, Material bottom-sheet look | Same |
| System UI | **Native**: `UIAlertController`, action sheets, `UIMenu`, share sheet, `UIDatePicker`, permission explainers | **Native**: Material dialogs via the bridge where the web version feels off, share sheet, date/time pickers | Web components |

The navigation components are therefore contracts with a **web
implementation everywhere**, plus one native-driven case (the iOS tab bar):

| Component | Contract (same props everywhere) | iOS shell | Android shell / web |
|---|---|---|---|
| `AppShell` | `nav` items, `content`, `secondary` (two-pane), `variant` app/game, `activeStripSlot`, `returnToGameSlot` | Sends the tab model to `NavChrome` (native `UITabBar`) and renders the content area, top bar and sheets in the webview | Renders `NavigationBar` (Android) / TabBar, `NavigationRail`, `Sidebar` (web) in DOM per look and window class |
| `TabBar` / `NavigationBar` / `NavigationRail` / `Sidebar` | `items: {id, icon: IconName, label: Msg, badge?: number \| 'dot'}[]`, `value`, `onChange` | `TabBar` is a **descriptor only**: a serialisable tab model (icons exported as SF-Symbols-compatible custom symbols from the icon pipeline, labels resolved from the catalog); no pixels drawn by us | Drawn component (M3 `NavigationBar` on Android; web tabs/rail/sidebar) |
| `TopBar` | `title: Msg`, `leading`, `trailing` actions (`{icon, label: Msg, onPress}`), `largeTitle`, `subtitle` | Web-rendered, iOS look | Web-rendered, M3 / web look |
| `StackScreen` | `id`, `title: Msg`, `presentation` push/modal/sheet/fullScreen, `onBack`, `backBehaviour` default/confirm | Router route with web push transition and **interactive edge-swipe-back** | Android: router route with **predictive-back** preview scrubbed from native progress events. Web: history route; browser back closes sheets and dialogs |
| `Sheet` | as §5.3 | Web-rendered with detents | Web-rendered (M3 look on Android) |
| `BackHandler` (hook/action) | `onBack(): 'handled' \| 'default'` | Vetoes the edge-swipe for forms with unsent drafts | Android: receives native predictive-back start/progress/commit/cancel; web: `popstate` |
| Alerts, menus, share, pickers | `Dialog`, `Menu`, `Select`, date/time pickers | **Native** via the bridge (`UIAlertController`, `UIMenu`, share sheet, `UIDatePicker`) | Android: native share and pickers, Material dialogs via the bridge; web: drawn |

Rules:

1. **Nav content is data, not markup.** Tab items, titles and bar actions are
   props (`Msg`, `IconName`, callbacks), so the iOS tab model can be sent to
   `NavChrome`. Game status lives in the content area (RoleBanner,
   ActiveStrip), never in bars.
2. **No layout dependency on bar height.** Content reads insets from
   `SafeArea` (`--wp-inset-top/bottom`, injected by the shell, including the
   native tab bar's height on iOS). Docked `HandTray`, `ReturnToGameBar` and
   `Composer` sit on the bottom inset.
3. **Brand-consistent game chrome stays ours**: RoleBanner, ActiveStrip,
   takeovers, cards and timers.
4. **Gallery:** the iOS tab-bar story runs in the real shell on device and as
   a labelled "native tab bar simulation" frame on the web; VR covers the web
   rendering, on-device smoke screenshots cover the shells (§6.4). Spike S5
   (05 §1.6) gates the Liquid Glass tab bar over web content.
5. **Icons for the native tab bar** come from the same icon pipeline (§2.7).

*Fallback if the product owner picks React Native + Expo instead (05 §1.4):*
Expo Router native tabs and native stack (large titles, `formSheet` detents,
predictive back via react-native-screens); the same contracts would map to
navigator options instead of DOM.

---

## 4. Accessibility

Target: **WCAG 2.2 AA** for all screens, AAA contrast (7:1) for body text and
timers where feasible, and platform accessibility conventions (VoiceOver,
TalkBack, Switch Control, Voice Control, keyboard on web).

### 4.1 Requirements matrix

| Requirement | Rule | Enforcement |
|---|---|---|
| Contrast (1.4.3, 1.4.11) | Text ≥ 4.5:1 (target 7:1 body), large text ≥ 3:1, control boundaries and meaningful graphics ≥ 3:1 | Token lint, axe in gallery, VR baselines in all themes |
| Use of colour (1.4.1) | Every colour-coded meaning has an icon, text or pattern: roles (glyph + word), categories (glyph + name), card types (glyph + frame), status (icon), timer urgency (icon + label + numeral weight), map elimination (hatch) | Gallery "greyscale" toggle — every story must remain understandable in greyscale (manual review checkbox in DoD) |
| Target size (2.5.8) | ≥ 48 (we exceed 24×24) | Gallery target overlay + automated check of hit-rect sizes in component tests |
| Dragging (2.5.7) | Every drag (reorder hand, map pan for border editing, sheet drag) has a non-drag alternative (buttons, "move up/down", vertex list editor) | Spec review |
| Focus visible / not obscured (2.4.7, 2.4.11) | 3 px focus ring; sticky ActiveStrip and bottom bars use `scroll-padding` so focused items are never hidden | Keyboard tests in gallery |
| Timing adjustable (2.2.1) | Game deadlines are essential timing (rules-defined) — exempt, but the app gives warnings at thresholds and never auto-submits on the user's behalf except hold-to-confirm completion | Documented exemption |
| Pause, stop, hide (2.2.2) | Pulsing/flashing urgency stops in reduced motion; all animation ≤ 5 s or user-stoppable | Motion tokens |
| Three flashes (2.3.1) | Critical timer flash ≤ 1 Hz | Spec |
| Consistent help (3.2.6) | Rules reference ("?") in the same place on every game screen | Layout spec |
| Accessible authentication (3.3.8) | Passkeys first; email one-time code supports paste and autofill (`one-time-code`), and email magic link as an alternative; no cognitive tests; the unlock challenge asks for a word from the physical rulebook (copy from print is allowed and it is not a memory test) | Component spec |
| Redundant entry (3.3.7) | Room settings remembered, map defaults prefilled | Flows |
| Reflow (1.4.10) | Web works at 320 CSS px without horizontal scroll (except the map) | VR at 320 px |
| Text spacing (1.4.12) | No clipped text with increased letter/line spacing | Gallery "text spacing" toggle |

### 4.2 Dynamic Type and font scaling

- All text uses semantic type roles bound to platform text styles. iOS:
  `UIFontMetrics`/`.font(.body)` (native) or `-apple-system-body`-derived
  scaling in a webview (under Svelte + Capacitor the shell injects the current
  content size category as a CSS variable `--wp-font-scale` because WKWebView
  doesn't apply Dynamic Type to arbitrary CSS; under RN, `allowFontScaling` and
  `PixelRatio.getFontScale()` apply natively). Android: sp units, `fontScale`
  injected the same way for a webview. Web: `rem`-based, honours browser zoom and default font size.
- Supported range: 80%–310% (iOS AX5). Components must not clip, overlap or
  truncate essential text up to 200%. Between 200% and 310% layouts switch to
  **accessibility layouts**: horizontal button pairs stack vertically, HandTray
  switches from fan to list, AnswerControls stack full-width, card grids
  become single column, TabBar labels move under icons or the bar becomes a
  menu.
- Timers scale with Dynamic Type but are capped (`timer.xl` max 120 pt) and
  switch format (e.g. `1:04:12` → `1h 04m`) rather than overflow.
- Map labels scale with font scale (MapLibre `text-size` expression fed by
  `--wp-font-scale`).

### 4.3 Screen readers

General: every interactive element has an accessible name, role and state.
All accessible names, hints, value texts and announcements come from the
message catalogs like visible text (§4.7); a component never builds an a11y
string itself;
icons-only buttons have labels; decorative art (banners when the
state is already announced, sigils next to text) is hidden from AT; feed
messages are grouped so one swipe reads one message ("Mia, seeker team,
2 minutes ago: Are you within 1 kilometre of me? Pending, 3 minutes 40 seconds
left to answer.").

**Timers** (Countdown, RunClock, GameDayTimer, CurseCard timers):

- The ticking text is `aria-live="off"` (web `role="timer"`), and on native the
  accessibility value updates only when focused. Nothing is announced per
  second.
- Threshold announcements are posted once each via a polite live region /
  `UIAccessibility.post(.announcement)` / `View.announceForAccessibility`
  replacement (`AccessibilityEvent` live region on Android):
  - Question deadline (5 min): at 2 min, 30 s, expiry, then every 2 min
    while overdue (same cadence as the reminder notifications, V2-13).
  - Photo deadline (10/20 min): at 5 min, then the same V2-13 cadence (2 min,
    30 s, expiry, every 2 min while overdue).
  - Hiding period: at 10 min, 5 min, 1 min, expiry.
  - Curse durations: at 50%, 1 min, expiry.
  - Paused/resumed: immediately ("Game paused. All timers stopped.").
  Thresholds are configurable per timer kind in the component (`announceAt`).
- When focused, the timer reads a natural duration: "Answer deadline,
  3 minutes 20 seconds remaining" (formatted with `Intl.DurationFormat` style
  `long`), never "three colon twenty".
- Overdue states read "Overdue by 1 minute. Hider clock paused." (D7).

**Cards:** HiderCard reads type, name, value for the game size, and state:
"Curse of the Bridge Troll. Curse card. Casting cost: seekers must be at
least 5 kilometres from you. In hand. Actions available." Custom actions
(VoiceOver rotor / TalkBack actions / web menu button) expose
Play/Cast/Discard/Details instead of hidden gestures.

**Map:** the map is inherently visual. Every map screen offers a **MapSummary**
(text alternative): remaining candidate area as a list of plausible stations
(count + names, sorted by distance), last answered question geometry in words
("Eliminated everything more than 1 km from your 14:02 location"), distances
to teammates. Markers are focusable in a defined order (self, team, stations
near self) when the map has focus.

### 4.4 Reduced motion

Honours `prefers-reduced-motion`, iOS Reduce Motion, Android "Remove
animations". Every motion token has an `instant`/cross-fade replacement (see
§2.8 table). Parallax, 3D flips, shakes, banner slams, wipes and pulsing are removed;
state changes still happen and are reinforced by haptics/sound if enabled.
The map disables fly-to animations (jump cut instead).

### 4.5 Colour-independent cues (examples)

| Meaning | Colour | Non-colour cue |
|---|---|---|
| Hider vs seeker | orange vs blue | Glyph, role word in RoleBanner, avatar ring style (hider: dashed, seeker: solid) |
| Category | six hues | Glyph + category name on every card and chip |
| Answer yes/no | none (neutral ink) | ✓ / ✗ glyph and word |
| Hotter/colder | orange/blue | Up/down chevrons and the word |
| Eliminated area | dark | Hatch pattern |
| Timer urgency | neutral → amber → red | Icon (clock → alert → alarm), label ("Hurry"), weight, size, haptic |
| Card type | amber/blue/navy-red (provisional) | Card anatomy (value strip / hexagon glyph / red header band + casting-cost box), type glyph, type word |
| Online/offline | navy/grey | Text + icon in ConnectionStatusBanner and SyncStatusIndicator |
| Delivered / not yet delivered | none / amber / red | Clock-arrow glyph, the words "Not delivered yet", dashed outline, position in the outbox list |
| Computed vs asserted | solid vs dashed frame | Provenance line text ("Computed · map v12" / "Asserted by Ana") and icon |
| Map yes/no regions | green/red (rulebook) | Solid vs 45° hatch, uppercase region label |

### 4.6 Internationalisation readiness

- **Strings:** see §4.7. Every visible and accessible string comes from a
  message catalog (Unicode MessageFormat 2, one source locale, review status per
  message; V2-6), with plural/select rules and gender-neutral phrasing. No
  string concatenation in components.
- **RTL:** logical properties only (`padding-inline-start`, `inset-inline-end`,
  Compose `start/end`, iOS leading/trailing). Directional icons mirror. Timers,
  scores, phone numbers and codes are wrapped in LTR isolation (`<bdi dir="ltr">`
  / `⁦…⁩`) so `12:04` never reorders. The HandTray fan and card draw
  motion mirror. Map does not mirror.
- **Long words:** German test string set includes "Bahnhofsvorplatzüberdachung",
  "Verwaltungsbezirksgrenze", "Hochgeschwindigkeitsstrecke"; gallery pseudo-locale
  expands strings by 40% and adds accents (`[Ŝéñð ḿé å þĥöţö ŏƒ … ]`). Buttons
  grow in height before they truncate; card titles shrink along `wdth`.
- **Numbers, dates, durations:** `Intl.NumberFormat`, `Intl.DateTimeFormat`,
  `Intl.RelativeTimeFormat`, `Intl.DurationFormat` (native equivalents:
  `Duration.formatted`, `MeasureFormat`). 12/24 h from locale. Locale-native
  digits (Arabic-Indic etc.) remain tabular.
- **Units (V2-2):** the unit system is a **game setting**. Inside a game,
  `GameContext.units` (`metric` | `imperial`) is the only input: `DynamicUnit`,
  `formatDistance`, `MeasureTool`, map scale bar, zone radius labels and
  curse/question values all read it, and **no component accepts a per-user
  unit preference**. Rules values are never converted (D8): the unit system
  picks the rules' paired value. Computed distances ("seekers are 3.2 km
  away") use `Intl.NumberFormat(…, {style: 'unit', unit: 'kilometer' | 'mile'
  | 'meter' | 'foot'})` with the game's unit system. Outside a game (map
  authoring, map browsing) `GameContext` is absent and components fall back to
  `LocaleContext.defaultUnits` (derived from the locale's measurement system).
- **Time (V2-4):** all time props are Temporal values. `Temporal.Instant` and
  `Temporal.ZonedDateTime` are formatted with `Intl.DateTimeFormat` in
  `GameContext.timeZone` (the room's IANA zone) inside games, so every
  player sees the same wall times for game days, and the device zone is shown
  only as a secondary hint when it differs ("09:00 game time · 08:00 your
  time"). `Temporal.Duration` is formatted with `Intl.DurationFormat`
  (polyfilled where missing). Outside games, the device time zone is used.
- **Fonts:** Archivo covers Latin/Cyrillic/Greek; other scripts use the system
  font for everything including timers (tabular digits verified per script in
  the gallery locale matrix).

### 4.7 No string literals in components (V2-6)

**Rule.** `@jetlag/ui` components contain **no user-visible or
assistive-technology-visible string literals**. That covers labels, titles,
placeholders, button text, empty-state copy, error text, banner text,
tooltips, `aria-label`/`accessibilityLabel`/`contentDescription`,
`accessibilityHint`, live-region announcements, notification templates,
units ("km") and separators that carry meaning ("·" is fine, "of" isn't).
Every such string arrives as one of:

| Type | Shape | When |
|---|---|---|
| `Msg` (resolved message) | branded string produced only by `t(key, params)` from `@jetlag/i18n` | Default for all text props: `label: Msg`, `title: Msg` |
| `MsgRef` (message key + params) | `{ key: MessageKey; params?: Record<string, MsgParam> }` with `MessageKey` a union type generated from the source catalog | Components that need to re-render text on their own, e.g. a timer label with a changing duration param, or announcements fired at thresholds |
| Slot / children | composed content built from other components (`<Text msg={…}>`) | Rich content (cards, rule snippets) |
| Content-file text | card and question texts from game content files (V2-6), exposed as `Msg` via the content loader | `HiderCard`, `QuestionCard`, `RulesSnippet`, `MapRulesView` |
| User-generated text | `UserText` brand (chat messages, names, map names) | Never translated; rendered with `dir="auto"` and bidi isolation |

Components never call `t()` with a hard-coded key for their own content.
Built-in sub-texts (e.g. a Countdown's "Paused" label, a Dialog's default
"Cancel") are **props with defaults supplied by a `UiMessagesProvider`**: the
app passes a typed `uiMessages` object, built from catalog keys under
`ui.*`, once at the root. Each component's defaults are therefore also
catalog messages, reviewable and translatable like everything else.

**Accessibility strings.** Accessible names and summaries (e.g. the
QuestionCard summary "Radar question from Ben, 14:02…") are catalog messages
with MF2 placeholders (`{$category}`, `{$asker}`, `{$time :jl:datetime timeStyle=short}`,
`.match $answer yes {{…}} no {{…}} * {{…}}`). Durations and distances go
through the same MF2 functions as visible text (`{$remaining :jl:duration style=long}`,
`{$d :jl:distance}`), so screen readers get natural language.

**Formatting** (numbers, dates, durations, units, lists) is never
hand-concatenated. It goes through `Intl` via the Formatters (§5.1), with the
result passed as message params.

**Enforcement** (CI, together with 05's i18n lint):

- ESLint (RN/JSX) or `svelte-check` + eslint-plugin-svelte rule
  `jetlag/no-literal-text`: forbids text nodes and string literals in
  text-bearing props (`label`, `title`, `placeholder`, `alt`, `aria-*`,
  `accessibilityLabel`, `accessibilityHint`, `announce()` args) in
  `packages/ui/**` and `apps/*/screens/**`. Allow-list: punctuation-only
  literals and test files.
- Type level: text props are typed `Msg | MsgRef`, never `string`, so a raw
  string doesn't compile.
- Story lint: stories must import text from `@jetlag/fixtures/messages`
  (see below). Inline string args fail the story-lint check.
- Pseudo-locale VR run: the gallery's pseudo-locale wraps every catalog
  message in `⟦…⟧` and accents it, and a check fails any story whose rendered
  text contains an unwrapped Latin word (meaning a literal slipped through).

**How the gallery shows text variants.** Each story's text args are
**fixture message sets** (`@jetlag/fixtures/messages`), generated from the
real catalogs:

| Toolbar "message length" | Source | Purpose |
|---|---|---|
| `catalog` (default) | Source-locale catalog (en) via `t()` | Real copy, as reviewed |
| `short` | Shortest plausible variant per message (auto-picked from translations when present, else a `fixture.short.*` override) | Spacing and alignment with tiny labels |
| `long` | `fixture.long.*` variants and German real words ("Hochgeschwindigkeitsstrecke", "Verwaltungsbezirksgrenze") | Wrapping, `wdth` shrink, button growth |
| `pseudo` | Pseudo-localized: +40% length, accented, `⟦…⟧` brackets | Text expansion and literal detection |
| `rtl` | Pseudo-RTL (mirrored pseudo text with RLM marks) or `ar` when available, with `dir=rtl` | Mirroring, bidi isolation of timers/codes/units |

The story's Docs tab lists the **message keys** each prop uses, with review
status (from the catalog's review metadata, V2-6), so copy reviewers can see
every message in context. Native-only surfaces (Live Activities,
notifications) read static labels from the same catalogs, exported per platform by
05's i18n build (`.xcstrings` / `strings.xml`, a plural-only MF2 subset, 05 §15.4);
their dynamic lines arrive pre-rendered from the JS/server messages. Their snapshots are rendered
per message-length variant too.

---

## 5. Component inventory

Conventions: **Status** is the planned initial target (P1–P7 = build phase,
§7). Quoted UI text anywhere in this document ("Hurry", "Not delivered yet")
is the intended **source-locale copy** of a catalog message. Components
receive it through `Msg` props or `UiMessagesProvider` defaults, never as
literals (§4.7). "Look" column: `B` = brand-consistent, `A` = adapts per look, `N` = native
escape hatch. A11y notes are in addition to the global rules in §4.

### 5.1 Foundations

| Component / module | Purpose | Props / variants | Look | A11y notes | Phase |
|---|---|---|---|---|---|
| `tokens` | Compiled tokens (§2.12) | themes, looks, densities | — | Contrast-linted | P0 |
| `ThemeProvider` | Sets theme, role, density, motion, look, dir, locale | `theme`, `role`, `look`, `density`, `motion`, `dir`, `locale` | — | Propagates OS a11y settings | P0 |
| `GameContextProvider` (new) | Game-scoped settings every game component reads: **unit system** (V2-2), **game time zone** (V2-4), size, expansion flag, pinned map version, viewer role | `units: 'metric' \| 'imperial'`, `timeZone: string` (IANA), `size`, `expansion`, `mapVersion`, `viewerRole` | — | Absent outside games, where components use `LocaleContext` defaults | P0 |
| `UiMessagesProvider` / `Msg` types (new) | Supplies catalog-backed default texts for built-in component sub-labels, and the `Msg`/`MsgRef`/`UserText` brands (§4.7) | `messages: UiMessages` | — | Also supplies all a11y strings | P0 |
| `Text` | All text rendering | `msg: Msg \| MsgRef \| UserText` (no raw strings), `role` (type token), `tone` (primary/secondary/…), `numeric` (tabular), `maxLines`, `balance`, `uppercase` (display roles; skipped for caseless scripts) | A (font) | Scales with font scale; `as` heading levels; `UserText` gets `dir="auto"` | P0 |
| `Heading` | Semantic headings | `level` 1–4, maps to type roles | A | Real heading semantics (`accessibilityAddTraits(.isHeader)`) | P0 |
| `Icon` | UI + game icons | `name`, `size`, `weight` (outline/filled), `mirrorInRtl` (auto), `label?: Msg`, `container` none/hexagon | A (chrome alternates) / B (game) | Decorative unless `label` given | P0 |
| `Box` / `Stack` / `Inline` / `Grid` / `Spacer` | Layout primitives using space tokens | `gap`, `padding`, `align`, `wrap` | — | Logical props only | P0 |
| `Surface` | Background + elevation + radius | `level`, `tone`, `radius`, `border` | A (elevation style) | — | P0 |
| `SafeArea` / `Inset` | Safe-area aware padding | edges | A | — | P0 |
| `Pressable` | Base interaction (press, hover, focus, ripple/highlight, hit slop, haptic) | `hitSlop` (auto-extends to 48), `haptic`, `confirm` | A (ripple vs highlight) | Focus ring, keyboard activation | P0 |
| `VisuallyHidden`, `LiveRegion`, `Announcer` | AT helpers | `politeness`, `announce(msg, {once})` | N (native announce) | — | P0 |
| `Formatters` (`formatDuration(Temporal.Duration)`, `formatInstant(Temporal.Instant, {timeZone})`, `formatZoned(Temporal.ZonedDateTime)`, `formatDistance(metres, {units})`, `formatRelativeTime`, `formatCount`, `formatBytes`) | Shared `Intl`-based formatting; output is a message **param**, never a finished sentence | locale, `GameContext.units`/`timeZone` by default, style short/long/narrow | — | Long forms for AT | P0 |
| `useClock` / `ClockProvider` | Server-synchronised clock, fake clock for tests | `offset: Temporal.Duration`, `paused`, `now(): Temporal.Instant` | — | — | P0 |
| `useConnectivity` / `SyncProvider` (new) | Exposes connection state, outbox and sync state from 05's client store to components | `state`, `outbox: PendingIntent[]`, `lastSyncedAt: Temporal.Instant` | — | — | P0 |
| `LookProvider` | Resolves look | `look` | — | — | P0 |
| `Motion` helpers (`Transition`, `Spring`, `useReducedMotion`) | Motion tokens | — | A | Reduced motion | P0 |
| `haptics`, `sound` services | Token-driven feedback | `play(token)` | N | Respect settings | P0 |

### 5.2 Primitives — actions and inputs

| Component | Purpose | Key props / variants | States | Look differences | A11y | Phase |
|---|---|---|---|---|---|---|
| `Button` | Actions | variant primary/secondary/tertiary/destructive/ghost; size md/lg/hero; icon; `confirm` none/hold/twoStep; `fullWidth` | default, hover, pressed, focus, loading, disabled (with `disabledReason`), confirming (hold progress ring) | §3.3 | Min 48 h; loading announces "Sending…"; hold-to-confirm has an accessible alternative (double-tap → confirm dialog) | P1 |
| `IconButton` | Icon-only action | `icon`, `label` (required), variant standard/filled/tonal/outlined, size | as Button + `selected` (toggle) | iOS plain glyph; Android M3 icon button | Label required by type; tooltip on web hover/long press | P1 |
| `ButtonGroup` | Related actions, split actions | `orientation`, `connected` | — | M3 Expressive connected button group; iOS spaced capsules | Group label | P1 |
| `FAB` | Primary floating action (Ask question, Compose) | `icon`, `label` (extended), size | collapsed/extended | Android FAB; iOS → toolbar button or floating capsule; web → floating button | Label | P1 |
| `HoldToConfirm` | Irreversible action gate | `durationMs` (600), `label`, `onConfirm` | idle, holding (ring fills), confirmed, cancelled | B | Exposes as normal button; activation opens confirm dialog for AT users and when user preference is `twoStep` | P1 |
| `TextField` | Single-line text | `label`, `placeholder`, `supportingText`, `error`, `prefix/suffix`, `clearable`, `type` (text/email/tel/number/search), `autocomplete` | empty, filled, focus, error, disabled, read-only | iOS rounded filled; Android outlined floating label; web outlined | Label always visible (no placeholder-only); errors linked via `aria-describedby` | P1 |
| `TextArea` | Multi-line | `minRows`, `maxRows`, counter | as TextField | | Counter announced at limit | P1 |
| `SearchField` | Search catalogs (questions, stations, POIs) | `onSubmit`, suggestions slot | | iOS search bar with cancel; Android search bar (M3) | Combobox semantics with suggestions | P1 |
| `CodeInput` (OTP / room code) | Email one-time code (V2-7), room join code | `length`, `charset` digits/alnum, `autoSubmit` | empty, partial, complete, error, verifying | B (look-tinted) | Single underlying input (`autocomplete="one-time-code"`, iOS `.oneTimeCode` which also picks codes from Mail, Android autofill), paste whole code; announces "digit 3 of 6" | P1 |
| `Switch` | Boolean setting | `checked`, `label`, `description` | on/off/disabled | iOS switch; M3 switch with check icon | `role="switch"`; label clickable | P1 |
| `Checkbox` | Multi-select | `checked`, `indeterminate` | | iOS list checkmark style in lists; box elsewhere | | P1 |
| `RadioGroup` | Single choice | options | | iOS checkmark rows; M3 radios | Group label, arrow-key nav | P1 |
| `SegmentedControl` | 2–5 mutually exclusive options (S/M/L, units, map/feed) | `options`, `value`, `size` | | iOS segmented; M3 segmented buttons (check icon on selected) | `radiogroup` semantics | P1 |
| `Slider` | Continuous values (radar "choose" distance, rock count) | `min/max/step`, `marks`, `format` | | iOS slider; M3 Expressive slider with value indicator | Value text uses formatter; +/- stepper buttons alongside (no drag-only) | P1 |
| `Stepper` | Integers (rotations, push-ups count) | `min/max/step` | | iOS stepper; Android +/- icon buttons | | P1 |
| `Select` | Choose from list | `options`, `searchable` | | iOS menu/picker sheet; Android exposed dropdown; web listbox | Listbox semantics | P1 |
| `DateTimePicker` | Game day schedule, end-of-game time | `mode` date/time/datetime, `value: Temporal.ZonedDateTime` (time/date modes: `Temporal.PlainTime` / `Temporal.PlainDate`), `min`/`max` (same types), `timeZone` (defaults to `GameContext.timeZone`, shown as a suffix chip, e.g. "Europe/Zurich"), `onChange(Temporal.ZonedDateTime)` | | Native pickers (N); value converted at the bridge boundary using RFC 9557 strings | Native a11y | P2 |
| `DurationInput` | Rest periods, custom durations | `value: Temporal.Duration`, `fields` (h/m/s), `min`/`max: Temporal.Duration` | | B with look styling | Spinbutton semantics | P2 |
| `PhoneInput` | **Later (v2+)**: phone/SMS sign-in is out of v1 (V2-7). Spec kept so it can be added without an auth-flow redesign | country picker, E.164 | | | `autocomplete="tel"` | Later |
| `MediaPicker` (trigger) | Choose/capture photo/video | `accept`, `capture` | | N (system camera/photo picker) | | P3 |
| `ChecklistItem` | One checkable/assessable line: assertions, curse clear conditions, curse cast checks, photo requirements, readiness and diagnostics rows | `label: Msg`, `status` unchecked/checked/pass/fail/unknown ("can't check"), `computed` ({value, mapVersion} when the server computed the condition from the map, V2-1), `evidence` slot (photo/video/text), `action` (e.g. Fix, Submit photo), `required` | unchecked, checked, pass, fail, unknown, needs evidence, disabled | iOS checkmark row; M3 checkbox row; web checkbox | Status in text, never icon/colour only; evidence slot labelled | P1 |

### 5.3 Primitives — display, feedback, containers, navigation

| Component | Purpose | Key props / variants | States | Look differences | A11y | Phase |
|---|---|---|---|---|---|---|
| `Avatar` | Player identity | `src`, `name` (initials fallback), size, `ring` (role/team colour, dashed for hider) , `presence` | loading, fallback, offline | B | Name as label; presence in label | P1 |
| `Badge` | Count/dot on icons | `count`, `max`, `dot`, tone | | | "3 unread" | P1 |
| `Chip` | Filters, selections, quick replies | `selected`, `icon`, `onRemove`, variant filter/input/suggestion | | iOS capsule; M3 chips | Toggle semantics | P1 |
| `Tag` | Static labels (Expansion, Asserted, Computed, Trickster active) | tone, icon | | B | Text label | P1 |
| `Tooltip` | Short explanation | `content` | | web hover/focus; mobile long-press | Not the only way to reach info | P1 |
| `Toast` | Transient feedback | tone, `action`, `duration` | | iOS top HUD; Android Snackbar; web toast | Polite live region; actions reachable; ≥ 6 s if action | P1 |
| `Banner` | Persistent inline message | tone, `title`, `actions`, `dismissible` | | B-ish | Status role | P1 |
| `Dialog` | Modal decision | `title`, `body`, `actions`, `destructive` | | §3.2 | Focus trap, initial focus on least-destructive action | P1 |
| `Sheet` | Bottom sheet / side panel | `size` fit/medium/large/full, `dismissible`, `blocking` (with "Peek" bar), `persistent` (non-modal, draggable detents over the map; side panel on desktop — the in-game status sheet), `header` | opening, open, dragging, closing, peeked | §3.2 | Escape/back closes; drag has close button alternative | P1 |
| `Popover` | Anchored contextual content | `anchor`, `placement` | | Mobile → sheet below 600 px | Focus management | P1 |
| `Menu` | Actions list | items, groups, destructive | | Context menu / dropdown / popover | Menu semantics, typeahead | P1 |
| `Tabs` | In-page sections (Hand / Discard, Asked / Catalog) | `items`, `variant` primary/secondary | | iOS segmented-style or underline; M3 tabs | `tablist` | P1 |
| `TabBar` / `NavigationBar` / `NavigationRail` / `Sidebar` | App-level nav | `items` (icon, label, badge), `value` | | §3.2 | Labels always shown | P1 |
| `TopBar` | Screen header | `title`, `leading`, `trailing`, `largeTitle` | collapsed/expanded | iOS nav bar; M3 top app bar | Heading level 1 | P1 |
| `AppShell` | Combines nav containers per window class | `nav`, `content`, `secondary` (two-pane) | | | Landmarks (`nav`, `main`) | P1 |
| `ListItem` | Rows in lists | `leading`, `title`, `subtitle`, `trailing`, `onPress`, `swipeActions` | | iOS inset grouped; M3 list | Swipe actions duplicated in Menu | P1 |
| `List` / `ListSection` | Grouping | `header`, `footer`, `inset` | | | | P1 |
| `Card` (generic) | Container for non-game content | `variant` elevated/filled/outlined, `onPress` | | | | P1 |
| `Divider` | Separation | inset | | | Decorative | P1 |
| `Skeleton` | Loading placeholders | shape (text/avatar/card/map) | shimmer (reduced motion: static) | | `aria-busy` on container | P1 |
| `Spinner` / `LoadingIndicator` | Indeterminate loading | size | | iOS spinner; M3 Expressive loading indicator | Label "Loading" | P1 |
| `ProgressBar` / `ProgressRing` | Determinate progress (uploads, hold-to-confirm, deadlines) | `value`, `max`, `tone`, `thickness` | | M3 wavy progress on Android look | `progressbar` + value text | P1 |
| `EmptyState` | Nothing to show; also locked features | `icon`/`illustration`, `title`, `body`, `action`, `variant` empty/locked (lock icon, one-sentence reason, "Unlock" CTA, "Why?" link) | | B | Heading + action | P1 |
| `ErrorState` | Recoverable errors | `retry`, `details` | | B | | P1 |
| `KeyValue` / `DefinitionList` | Settings summaries, score breakdown rows | `items` | | | | P1 |
| `Accordion` / `Disclosure` | Rule details, curse clarifications | `expanded` | | | `aria-expanded` | P1 |
| `RulesSnippet` | Renders rule markdown with SizePill/DynamicUnit elements | `markdown`, `size`, `units` | | B | Headings preserved | P2 |
| `MediaViewer` | Full-screen photo/video viewer (answers, evidence) | `items`, zoom, share, save | | iOS/Android gestures; web lightbox | Zoom buttons, alt text, captions | P3 |
| `PermissionPrimer` | Explain before OS prompt (location while-in-use, notifications, camera, motion) and the no-prompt "sharing during your run" explainer (`kind=locationRun`) | `kind`, `platform`, `state` (notAsked/denied/limited/granted), CTA, "Open settings" | | Copy & illustration per platform. Location copy must say: one *While Using* prompt (no *Always*), keep Precise on, sharing continues with the screen off only during your runs, shows the blue indicator / Live Activity (iOS) or a "Sharing location" notification (Android), stops at pauses/rest/end, and closing the app from the app switcher stops it | Plain-language reasons; never blocks non-dependent features | P1 |
| `ConnectionStatusBanner` | Offline / reconnecting / server maintenance, with outbox summary | `state` online/reconnecting/offline/maintenance/degraded, `retryAt: Temporal.Instant`, `pendingCount`, `urgentPending` (an item with a running deadline), `lastSyncedAt`, `onOpenOutbox` | online (hidden), reconnecting, offline, offline-with-urgent (red, "Your answer hasn't been delivered"), maintenance, back-online (2 s confirmation) | B | Polite announcement on change, assertive once for offline-with-urgent; not colour-only | P2 |
| `SyncStatusIndicator` (new, V2-5) | Small always-visible sync state in the game top bar / RoleBanner | `state` synced/syncing/pending(n)/offline/error, `lastSyncedAt`, `onPress` (opens OutboxSheet) | synced (quiet check), syncing (spinner), pending (amber count), offline (cloud-off + "Offline · 3 min"), error | B | Text label always ("Offline, last synced 3 minutes ago") | P2 |
| `DeliveryStatus` (new, V2-5) | Per-item delivery state on anything the user sends: messages, answers, questions, curse casts, evidence | `state` queued/sending/delivered/failed, `deadline?: Temporal.Instant` (makes it urgent), `queuedAt`, `attempts`, `onRetry`, `variant` inline/badge/block | §5.9.12 | B | §5.9.12 | P2 |
| `OutboxSheet` (new, V2-5) | Everything waiting to be delivered, oldest first, deadline-bound items pinned on top | `items: PendingIntent[]` (kind, summary `Msg`, queuedAt, deadline, attempts, state), `onRetryAll`, `onDiscard(id)` (only for discardable kinds, e.g. chat drafts) | empty, pending, sending, failed | A (sheet) | List with per-item status text | P2 |
| `ResumableUploadProgress` (new, V2-5) | Progress for resumable media uploads (direct-to-bucket S3 multipart, 05 §3.4) that survives app restarts and network loss | `bytesSent`, `bytesTotal`, `state` waitingForNetwork/uploading/paused/processing/done/failed, `resumable`, `eta?: Temporal.Duration`, `onPause`/`onResume`/`onCancel` | waiting for network ("Will continue when online"), uploading, paused, processing (EXIF strip/transcode), done, failed | B | `progressbar` with value text; state changes announced politely | P3 |
| `FlowStepper` | Header for any multi-step flow (onboarding, create room, map editor wizard, ask question, cast curse) | `steps`, `current`, `onBack`, `status` per step | | Hexagon step markers on a line | "Step 2 of 4" | P2 |
| `FullScreenTakeover` | Full-screen moments: role change ("You're hiding now"), start sequence / hiding-order reveal, game over (PauseOverlay and RestPeriodScreen are specialisations) | `kind`, `title`, `body`, `actions`, `dismissible` | entering, shown, leaving | iOS full-screen cover; Android full-screen dialog; web overlay | Focus moved to title, assertive announcement once; dismiss via button | P2 |
| `Breadcrumbs` | Hierarchical location on web (map editor, settings) | `items` | | web only; collapses to back button on compact | `nav` landmark, `aria-current` | P1 |
| `ReturnToGameBar` | Sticky bar above the tab bar to re-enter a live game | `game`, `runClock`, `pendingQuestion`, `state` live/paused/resting, `pendingDelivery` (shows DeliveryStatus badge) | live, paused, resting | follows TabBar inset per look | Button with full summary | P2 |
| `LocationSharingPill` | Own location-sharing state in the game top bar | `state` sharing/stale/notSharing/private (hider)/paused/bufferedOffline (fixes recorded locally, uploading when back online), `age: Temporal.Duration` | as state | B | Text label always ("Sharing", "Stale 4 min"), tap opens diagnostics | P2 |
| `CoachMark` | First-run tooltip anchored to a UI element (once per role) | `anchor`, `title`, `body`, `step` | shown, dismissed | Popover per look | Reachable by keyboard/AT, dismissible, never blocks | P2 |
| `QrScanner` | In-app QR scanning for joining rooms | `onResult`, `torch` | permission needed, scanning, result, error | N (VisionKit / ML Kit via bridge); web `BarcodeDetector` or JS fallback | Manual code entry alternative always offered | P2 |

### 5.4 Game components — identity, lobby, onboarding

| Component | Purpose | Key props / variants | States | A11y | Phase |
|---|---|---|---|---|---|
| `SizePill` | Game size marker S/M/L (replaces `<size-pill>`; artwork modelled on the printed pill, TC O3) | `size` small/medium/large, `display` letter/short/long, `tone` solid/outline, `selected` | default, selected, disabled (e.g. tentacles not in small) | Reads "Small game", letter hidden from AT | P2 |
| `SizeValue` | Shows the value for the current size, or all three with the current one emphasised (card values like "[S10, M20, L30] min") | `values: {small, medium, large}`, `current`, `format`, `showAll` | single, all-with-highlight | Reads only the current value unless `showAll` ("10 minutes in small games, …") | P2 |
| `DynamicUnit` | Paired imperial/metric value (replaces `<dynamic-unit>`) | `imperial`, `metric` (the rules' paired values). **No `system` prop**: reads `GameContext.units` (V2-2); outside a game reads `LocaleContext.defaultUnits`. `showAlternate` exists only in non-game contexts (rules reference, map authoring) | | Expanded AT label from catalog ("a quarter mile") | P2 |
| `TeamBadge` | Team name + colour token + member count | `team`, size, `role` | hiding, seeking, spectating | Name + role | P2 |
| `RoleBanner` | Persistent "You are hiding/seeking" header strip | `role`, `runIndex`, `phase` (hidingPeriod/seeking/endGame/paused; seekers get `endGame` only if `announceEndGameToSeekers` is on), `compact` | per phase; private indicator for hider | Region label; phase changes announced | P2 |
| `PlayerAvatarStack` | Overlapping avatars for teams | `players`, `max`, `size` | +N overflow | "Team Blue: Ana, Ben and 2 more" | P2 |
| `PlayerRow` | Player in lobby/list | `player`, `owner` (unlock), `host`, `locationSharing` state | ready/not ready, offline | | P2 |
| `LobbyTeamBoard` | Arrange players into teams, hiding order | `teams`, `unassigned`, `editable`, `hidingOrder` | drag or "Move to…" menu, randomise order animation | Non-drag alternative mandatory | P2 |
| `RoomSettingsSummary` | Read-only room config (size, units, time zone, map + pinned version, rotations, schedule) | `room` | | Key/value list | P2 |
| `InviteQR` | QR code for joining, styled as boarding pass | `url`, `roomName`, `expiresAt`, size | valid, expired, regenerating | QR has text alternative: short code + link; brightness boost on native while shown | P2 |
| `ShareLink` | Copy/share invite link | `url`, `title` | copied (2 s) | N (share sheet); "Link copied" announcement | P2 |
| `UnlockChallenge` | Page/line/word ownership proof | `product` base/expansion, `challenge {page, line, word}`, `attemptsLeft`, `onSubmit` | idle, typing, verifying, wrong (shake + message), locked out (cooldown Countdown), success (banner "VERIFIED") | Instructions as text; error via live region; no time limit | P2 |
| `UnlockBadge` | Shows which products a user unlocked | `products` | | | P2 |
| `EmailOtpVerification` (new, V2-7) | Verify email before the account is usable: address shown, 6-digit `CodeInput`, resend with cooldown, "open mail app", magic-link alternative, change-address link | `email: UserText`, `length` 6, `resendAvailableAt: Temporal.Instant`, `state`, `onSubmit`, `onResend` | awaiting code, verifying, wrong code (attempts left), expired, resend cooldown (TimerChip), verified (banner "VERIFIED"), rate-limited | Code field autofill; errors via live region; no time pressure beyond expiry | P1 |
| `PasskeyPrompt` (new, V2-7) | Explain and trigger passkey creation/sign-in; offer "Use email code instead" | `mode` create/signIn/upgrade (after email sign-up), `platform` (copy per OS), `state`, `onContinue`, `onSkip` | idle, waiting for OS sheet, success, cancelled (neutral, no error), unsupported (fallback to email code), error | OS sheet is native; prompt is fully keyboard/AT operable | P1 |
| `SocialSignInButton` (new, V2-7) | Apple / Google sign-in buttons following each provider's button guidelines | `provider` apple/google, `variant` (provider-mandated styles), `loading` | default, loading, error | N (native sign-in) / provider web SDK; provider-mandated labels come from the catalog | P1 |
| `DiceRoller` | Optional in-app die (D1) + manual entry of physical roll | `dice` 1–2, `sides` 6, `purpose` (curse name), `allowManual` | idle, rolling, result, manual-entry, submitted | Result announced; manual entry buttons 1–6 (big grid) | P5 |
| `CoinFlip` | Curse of the Oracle | `call` heads/tails | as DiceRoller | | P5 |
| `HangmanBoard` (curse helper, optional) | Hidden Hangman support: letters, wrong count, 30 s reply timer | `wordLength`, `guesses`, `wrong`, `maxWrong` 7, `replyDeadline: Temporal.Instant` | | Letter grid keyboard-accessible | P7 (nice to have) |
| `HidingOrderList` | Run order with status (lobby reveal, Next run tab, Game tab) | `runs` (team, status done/current/next/upcoming, score), `compact` | done, current, next, upcoming | Ordered list, "Run 3 of 6, Leo, next" | P2 |
| `MapRulesView` (new, V2-1) | "Map rules": what counts for each question category on the pinned map version: category definitions, counts, browse features on a map/list, source and curation notes, map version | `mapVersion`, `categories: CategoryDefinition[]`, `selected`, `onShowOnMap` | loading, ready, offline (from pack), outdated (room pins older version, read-only) | Headings per category, list alternative to map | P4 |
| `CategoryDefinitionCard` (new, V2-1; 03's `MapRuleEntry` is its `row` variant) | One category's definition on this map (e.g. "Museum: OSM `tourism=museum`, excluding … ; 42 on this map; curated by …"), with the rule text and examples included/excluded | `category`, `definition: Msg` (from map content), `count`, `includedExamples`, `excludedExamples`, `curatorNote: UserText`, `mapVersion` | `row` (one entry in the Map rules screen list), compact (in QuestionComposer/AnswerControls "What counts?"), full | Single region; examples as lists | P4 |
| `RoomCard` | Games-tab card for a room or game | `variant` live/upcoming/past, `room`, `role`, `runClock`, `badges` (pending question, curses), `winner` | live, upcoming, past, paused | Single button with summary | P2 |

### 5.5 Game components — time

| Component | Purpose | Key props / variants | States | A11y | Phase |
|---|---|---|---|---|---|
| `Countdown` | Any deadline (answer, hiding period, curse, move, cooldown) | see §5.9.1 | normal, attention, urgent, critical, expired/overdue, paused, scheduled | Threshold announcements | P2 |
| `CountUp` / `RunClock` | Hider's accumulated hiding time | see §5.9.2 | notStarted (hiding period), running, paused (reason), stopped (found), revealed bonuses | Focus reads total | P2 |
| `GameDayTimer` | Time until game day ends / next starts (wall clock; schedule times) | `schedule: {start: Temporal.ZonedDateTime, end: Temporal.ZonedDateTime}[]`, `hardOut?: Temporal.ZonedDateTime`, `state` active/rest/ended; times shown in `GameContext.timeZone` | active, ending soon, rest (shows resume time), ended | | P5 |
| `PauseOverlay` | Global pause (safety) full-screen state | `pausedBy`, `since: Temporal.Instant`, `reason`, `confirmations` (pauser + one per side, V2-13), `canForceResume` (host), `onConfirm`, `onForceResume` | paused, resume requested (shows who has confirmed: pauser, hider side, seeker side), host force-resume confirm step, resuming countdown (3‥2‥1), confirmation pending delivery (offline) | Assertive announcement once; resume is not a single tap | P5 |
| `RestPeriodScreen` | Between game days; "return to your positions" reminder; game-day start needs host or one confirmation per team (V2-13) | `resumeAt: Temporal.ZonedDateTime`, `positionReminder`, `teamConfirmations`, `isHost` | resting, start requested, starting | | P5 |
| `ZonedTime` (new, requested by 03) | Displays a `Temporal.ZonedDateTime` (game-day start/end, hard-out, scheduled resume) in the **room time zone**, with a secondary local line when the viewer's zone differs ("09:00 · Sat 23 Dec (Zurich)" / "08:00 your time"). DST-aware: the offset comes from the zoned value, never a fixed offset; ambiguous/skipped times are flagged | `value: Temporal.ZonedDateTime`, `viewerTimeZone` (device default), `style` time/date/datetime/relative, `showSecondary` auto/always/never | same zone (one line), different zone (two lines), DST transition note | Reads both times in one catalog sentence | P2 |
| `TimerChip` | Compact timer for lists/strips | `kind`, `deadline: Temporal.Instant`, `basis` (same clock rules as Countdown) | same states as Countdown in miniature | | P2 |
| `LiveActivity` (native, iOS) / `LiveUpdate` (native, Android) | Lock-screen countdowns: hiding period, question deadline, active curse, run clock | SwiftUI/Compose templates bound to tokens | compact/minimal/expanded (Dynamic Island) | Native | P5 |

### 5.6 Game components — questions, cards, curses, feed

| Component | Purpose | Key props / variants | States | Phase |
|---|---|---|---|---|
| `QuestionCategoryIcon` | Category glyph in coloured disc/band | `category`, size, `variant` disc/band/plain, `disabled` (Spotty Memory, size-locked) | | P2 |
| `QuestionCategoryTile` | Category entry in catalog (name, cost "Draw 3 keep 1", count left) | `category`, `cost`, `available`, `disabledReason` | available, disabled (curse/size), all asked | P4 |
| `QuestionCatalog` | Browse/choose a question | `catalog`, `asked` (with repeat-cost multipliers), `size`, `blocked` (Drained Brain, Spotty Memory, Gilded is secret!) | | P4 |
| `QuestionComposer` | Fill parameters (radar distance, thermometer start/end pins, matching subject, tentacle target). Shows a **"This question uses"** block (requested by 03): the map features the answer will be computed from (`CategoryFeatureList` compact, with count and "show on map") plus a "What counts?" `CategoryDefinitionCard` for the pinned map, instead of asking seekers to clarify ambiguity (V2-1) | `question`, `params`, `usesFeatures: FeatureRef[]`, `costPreview` (incl. repeat multiplier, Overflowing Chalice not visible to seekers), `mapVersion` | draft, valid, blocked by curse (reason), queued offline (DeliveryStatus), sending | P4 |
| `QuestionCard` | Question instance everywhere (feed, history, strip) | §5.9.3 | catalog, draft, queued (not yet delivered), pending, answered, vetoed, randomized, timed-out, cannot-answer, null, superseded | P4 |
| `AnswerControls` | Hider's answer input, built around the computed answer | §5.9.4 | | P4 |
| `ComputedAnswerPanel` (new, V2-1) | Server-proposed answer + explanation + provenance; the hider reviews and sends | §5.9.13 | computing, ready, sent, location stale, location missing, trickster available (hider only), not computable (photo) | P4 |
| `AnswerExplanationVisual` (new, V2-1) | Rulebook-style diagram explaining *why* (radar circle with hider inside/outside, Voronoi cell of nearest feature, measuring buffer, thermometer bisector, tentacle regions). Hider sees own position; seekers see the result side only | `question`, `answer`, `geometry` (role-filtered), `viewer` hider/seeker, `variant` mini/full | preview, result | P4 |
| `AnswerProvenance` (new, V2-1) | One-line provenance: "Computed from map v12 · location 14:02:10 (8 s old, ±12 m)" or "Asserted by hider · location unavailable" | `kind` computed/asserted/human, `mapVersion`, `locationAt: Temporal.Instant`, `accuracyM`, `reason`, `tricksterWindow: boolean` | computed, asserted, human (photo), **tricksterWindow** (seeker side: every answer in an active Trickster window shows the uniform "Trickster active — may be false" marker with the warning tone, never revealing which answer was the lie; hider side additionally sees "Trickster used" on the overridden one) | P4 |
| `TricksterOverride` (new, V2-1) | Hider-only control to send a different answer while Curse of the Trickster has uses left; shows "1 of 3 questions" and a private confirmation | `usesLeft`, `options`, `onOverride` | available, armed, used, exhausted | P5 |
| `StaleLocationFlag` (new, V2-1/V2-5) | Flag that the answer was asserted because location was stale/missing, shown on the card for both sides | `age: Temporal.Duration`, `lastFixAt: Temporal.Instant`, `asserted: true` | stale, missing | P4 |
| `AnswerSummary` | Compact display of an answer in history | `answer`, `question` | | P4 |
| `QuestionHistory` | Answered questions list, filterable by category | `questions`, `filter` | | P4 |
| `HiderCard` | Card instance | §5.9.5 | | P5 |
| `DrawKeepPicker` | Draw N keep K | §5.9.6 | | P5 |
| `HandTray` | Hider's hand with limit indicator | §5.9.7 | | P5 |
| `DiscardPile` | Discard history | `cards`, `expanded` | | P5 |
| `DeckCounter` | Cards left in deck (and reshuffle note) | `remaining`, `total` | | P5 |
| `CardDetailSheet` | Full card text, clarifications, actions | `card`, `size`, `actions` | | P5 |
| `CurseCard` (active) | Active curse tracker | §5.9.8 | | P5 |
| `CurseCastFlow` | Multi-step casting wizard | §5.9.9 | | P5 |
| `PowerupPlayFlow` | Play powerup (discard choices, Duplicate target, Move confirmation & timer) | `card`, `hand`, steps | | P5 |
| `TimeTrapMarkerCard` | Placed time trap with growing value | `station`, `value: Temporal.Duration`, `nextIncreaseAt: Temporal.Instant` | active, triggered, expired at run end | P5 |
| `ActiveStrip` | Persistent strip: pending question + active curses | §5.9.10 | | P4 (questions) / P5 (curses) |
| `FeedList` | Virtualised feed | `items`, `unreadMarker`, `loadOlder`, `jumpToLatest` | loading older, new messages pill | P3 |
| `MessageBubble` | Text message | `author`, `own`, `text: UserText` (basic formatting: bold, italic, strike, code, links, line breaks, emoji), `reactions`, `delivery` (DeliveryStatus: queued/sending/delivered/failed), `sentAt: Temporal.Instant`, `replyTo`, `edited` | queued (dashed outline, "Not delivered yet"), sending, delivered, failed (retry) | P3 |
| `MediaMessage` | Image/video message (EXIF-stripped) | `media[]` (grid 1–4), `caption`, `upload` (ResumableUploadProgress), `delivery` | waiting for network, uploading (resumable), paused, failed (retry), processing, ready | P3 |
| `VoiceMessage` | Voice message in the feed | `durationTotal: Temporal.Duration`, `waveform` (peaks array), `src`, `playback` (position, rate 1/1.5/2), `playedBy[]`, `upload` (ResumableUploadProgress), `delivery` | queued, uploading, processing, ready, playing, paused, played (dimmed dot), failed (retry). A11y: play/pause button with duration label; scrubber is a slider with time value text; waveform is decorative | P3 |
| `VoiceRecorder` | Hold-to-record mic control inside `Composer` | `maxDuration: Temporal.Duration` (PT5M), `onRecorded`, `permission` | idle, permission needed (opens `PermissionPrimer`), recording (timer, live level meter, "slide to cancel"), locked (hands-free, stop/send buttons), too short (< 1 s, discarded silently), limit reached (auto-stop). Haptic tick on start/lock/cancel. A11y: tap-to-start/tap-to-stop alternative to press-and-hold | P3 |
| `LocationPinMessage` | Shared location pin (thermometer start/end, "we are here") | `point`, `label`, `accuracy`, `staticMap` | | P3 |
| `SystemEventMessage` | Run started, hiding period ended, end game started (seekers only if `announceEndGameToSeekers` is on), paused, found, card count changes (seekers see only public info) | `event`, `at: Temporal.Instant`, `variant` default/`reconciled`/`catchUp` | default; `reconciled` (an offline intent was changed or rejected on sync, §5.9.12); `catchUp` (one collapsible summary after reconnect: "While you were offline (12 min): 2 questions answered, 1 curse cast, 14 messages" with jump links) | P3 |
| `RichCardMessage` | Wrapper for QuestionCard/CurseCard/Powerup announcements/Time trap/Score in the feed | `kind`, `payload` | | P3/P4/P5 |
| `ReactionBar` / `ReactionPicker` | Emoji reactions | `reactions` with counts and own, `quick` set | | P3 |
| `Composer` | Text input + attachments + send | `value`, `attachments`, `mentions` off, `replyTo`, `softBlock` (reason + "Send anyway" override, e.g. Curse of the Zipped Lip soft-blocks the seekers' chat for its duration — 01 card 59), `disabled`, `offline` | idle, typing, attaching, sending, offline ("Messages will send when you're back online"; send still enabled, items go to the outbox) | P3 |
| `AttachmentTray` | Pending attachments with remove/progress | `items` | | P3 |
| `FormattingToolbar` | Bold/italic/strike/code (optional; markdown-lite shortcuts) | | | P3 |
| `TypingIndicator` | "Seekers are typing" | `who` | | P3 |
| `ScoreBoard` | Standings across runs | §5.9.11 | | P7 |
| `RunSummary` / `ScoreBreakdown` | End-of-run results | §5.9.11 | | P7 |
| `RunTimeline` | Visual timeline of a run (questions, curses, pauses) | `events` | | P7 |
| `NotificationPreview` (gallery only) | Renders push notification text templates for review, per role, to check no hider info leaks | `template`, `role` | | P5 |
| `CardSelectGrid` | Multi-select cards to pay a cost (discard N, discard ≥ X min of bonuses, discard a powerup) or forced discard | `cards`, `constraint` (count/type/minutes), `selected`, `discardMeShortcut`, `disabledReason` per card | selecting, satisfied (running total ✓), invalid | P5 |
| `CooldownList` | Named per-item cooldown timers (Jammed Door doorways, retry waits) | `items` ({label: UserText \| Msg, deadline: Temporal.Instant, basis}), `onAdd` | empty, running, expired | P5 |
| `EvidenceCapture` | Photo/video/text evidence for curse costs and clear conditions, EXIF stripped | `requirements` (ChecklistItem list, computed items pre-filled from the map where possible, V2-1), `media` (photo/video/multi), `caption` | empty, capturing, uploading (resumable), queued offline, submitted, failed (retry) | P5 |
| `PhotoCapture` | Camera for photo answers: default lens, zoom lock (1× / ≤ 3×), normal aspect ratio, framing guides, requirement checklist | `zoomMax`, `guides`, `requirements` | permission needed, live, captured, uploading (commit-then-upload, 05 §3.4: the answer intent with the photo hash lands first and counts at receipt; the 320 px thumbnail then the full file upload resumably) | P4 |
| `ActivityTimer` | Start/stop timer with result entry (Bird Guide, Labyrinth, Strider, Strongman) | `maxDuration: Temporal.Duration` (from SizeValue), `basis` game, `resultField` | idle, running, stopped, result entered | P5 |
| `ShareResultImage` | Generated result image for sharing (no locations other than map name) | `game`, `standings`, `theme` | rendering, ready | P7 |

A11y notes for 5.6 are in the deeper specs below; the general rule is that
every rich card has a single accessible summary plus explicit actions.

### 5.7 Map components

All map components wrap **one map renderer** (V2-1): MapLibre GL JS behind
05's `MapSurface` (`@jetlag/map`), the same code on web and in the Capacitor
shells' webview (05's recommended stack; 02 §7.1). (RN fallback: GL JS in an
embedded web surface, never MapLibre Native, per 02 §7.1.) Components talk only to `MapSurface` and the overlay styling comes from
the `map-style` tokens (§2.2.7), compiled into one MapLibre style spec that
both renderers consume. Components receive **already role-filtered data**;
no map component accepts hider-private data in a seeker context.
The type system enforces this: hider-only layers take a `HiderPrivate<T>`
branded type that only the hider data store can produce (D6).

| Component | Purpose | Key props / variants | States | Look | A11y | Phase |
|---|---|---|---|---|---|---|
| `MapView` | Base map, camera, gestures, theme-matched basemap | `basemap` light/dark/satellite (auto), `bounds`, `camera`, `interactive`, `attribution`, `source` online/offlinePack | loading tiles, offline pack (full fidelity), offline without pack (cached tiles only, banner), error | B (controls position follow look) | `MapSummary` companion required on screens | P6 (spike in P2) |
| `PlayerMarker` | Live player location | `player`, `role`, `heading`, `accuracy`, `fixAt: Temporal.Instant`, `staleAfter: Temporal.Duration` (default `PT30S`), `lostAfter` (default `PT3M`), `self`, `deliveryLag` (self: fixes buffered offline) | live, **stale** (30 s–3 min, `map.player.stale`: 40% fill, dashed ring, age chip "1 min"), lost (> 3 min: grey hollow last-known pin, "last seen 12:04", no heading); display tiers per 02 §6.3, independent of `FIX_MAX_AGE`, paused (hidden), offline (last known + cloud-off badge) | B | Label from catalog "Ana, seeker, location 4 minutes old" | P6 |
| `StationMarker` | Transit station (also renders Time Trap stations with value badge and seekers' cleared/suspect marks) | `station`, `state` default/candidate/eliminated/selected/hiderStation(hider only)/revealed/timeTrap, `mark` cleared/suspect/photoMatch, `timeTrapValue`, `lines` | zoom-dependent (dot → dot+label) | B | Focusable list via MapSummary | P6 |
| `ZoneCircle` | Hiding zone (hider) / revealed zone (seekers after reveal) / tentative radius preview | `center`, `radius` (from size + Tiny Home / Prosperous Home modifiers), `variant` own/revealed/preview | | B | Radius in DynamicUnit | P6 |
| `QuestionGeometryOverlay` | Draws a question's geometry: radar circle, thermometer bisector, measuring buffer, matching Voronoi region, division match, tentacle circle + regions | `question`, `answer` (optional), `mode` preview/result, `variant` radar/thermometer/voronoi/measuring/tentacle/divisionMatch, `category` colour | preview (both outcomes outlined), result | B | Text description in MapSummary | P6 |
| `EliminationMask` | Union of eliminated areas | `geometry`, `opacity` from token, hatch | | B | "X% of map eliminated" | P6 |
| `CandidateArea` | Remaining possible area edge | `geometry` | | B | | P6 |
| `POIMarker` | POIs relevant to questions (museums, zoos…), exactly as defined by the pinned map version | `poi`, `category`, `provenance` (source/curated), `inAnswer` (used by a computed answer) | default, highlighted, used-in-answer (dot + diagram label) | B | | P6 |
| `MapLegend` | Explains visible layers & symbols | `layers` | collapsed/expanded | B | Always reachable; text not colour | P6 |
| `LayerToggle` | Show/hide layers (stations, POIs by type, admin divisions, questions, eliminated, players) | `layers`, `values` | | A (sheet vs popover) | Checkbox list | P6 |
| `MapControls` | Zoom, locate me, compass/north, follow mode, fit game | `controls` | following/not | A (placement) | 48 targets, labels | P6 |
| `MeasureTool` | Distance measuring like "Measure distance" in maps apps | `points`, `units` | | B | Readout via live region | P6 |
| `AdminDivisionLayer` | Admin divisions at levels 1–4 with labels | `level`, `highlight` | | B | | P6 |
| `TransitLineLayer` | Lines with operator colours (data, not tokens) | `lines` | | B | Line names in summary | P6 |
| `BorderEditor` tools | Player-map authoring: draw polygon/circle/rectangle, edit vertices, import GeoJSON/KML, exclusion zones, snap | `mode` draw/edit/delete, `shape`, `undo/redo` | | A (toolbar placement; web gets keyboard shortcuts) | Vertex list editor as non-drag alternative; keyboard nudging | P6 |
| `StationCurator` | Add/remove/merge stations or POIs in a player map; hosts the review queue and bulk actions | `kind` station/poi, `items`, `filters`, `queue` | browse, review queue, merge | A (web-first) | List alternative | P6 |
| `CurationQueueItem` (new, V2-1) | One ambiguous feature awaiting a decision (e.g. "Possible museum: OSM `tourism=gallery`, 'Kunsthalle'"), with reason, mini-map, source tags and decisions | `feature`, `reason` (ambiguousTag/duplicate/outsideBorder/missingName/lowConfidence/newInSource), `suggestion` include/exclude/merge, `onDecide(include \| exclude \| merge \| defer)`, `note` | pending, decided (undo), conflicting (another editor) | A | Keyboard shortcuts (I/E/M/D) on web, visible buttons always | P6 |
| `FeatureProvenance` (new, V2-1) | Where a feature came from and what happened to it: source (OSM id + tags, GTFS feed/stop id, OurAirports…), import date, curation decisions with author and time, map versions it appears in | `sources`, `decisions`, `versions` | compact (chip), full (sheet section) | B | Table semantics | P6 |
| `BulkActionBar` (new, V2-1) | Appears when several queue items or features are selected: include, exclude, merge, set category, defer, with count and undo | `selectedCount`, `actions`, `onAction`, `onClear` | idle, confirming (destructive bulk), applying (progress), undo window | A (bottom bar on mobile, toolbar on web) | Count announced; actions labelled with count from catalog plural | P6 |
| `CategoryDefinitionEditor` (new, V2-1) | Author the per-category definition shown to players: source tag rules, include/exclude lists, free-text note, preview count and examples | `category`, `rules`, `note`, `previewCount`, `examples` | editing, previewing, validation errors | A (web-first) | Form semantics | P6 |
| `MapSummary` | Text alternative to the map | `summary` | | B | — | P6 |
| `MiniMap` | Static thumbnail (feed pins, map cards in lists) | `bbox`, `overlays` | | B | Alt text | P3 |
| `MapAttribution` | Required data attribution (OSM, Protomaps, feeds, DEM) with full-attribution sheet | `entries` | collapsed, expanded | B | Always visible, reachable | P6 |
| `PlayerTrail` | Player's recent path, fading with age | `points`, `role`, `maxAgeMin` | live, historical | B | Summarised in MapSummary | P6 |
| `PinMarker` | Generic pins: hiding spot (hider), thermometer start/end, ask anchor (draggable before sending), saved/pause position, destination (Travel Agent), return-here (Rewind) | `variant`, `point`, `label`, `draggable` | default, dragging, selected | B | Label + coordinates text; keyboard nudge when draggable | P6 |
| `BorderLayer` | Map border with outside dimmed, and hatched exclusion zones | `border`, `exclusions`, `variant` border/exclusion | | B | Described in MapSummary | P6 |
| `CurseAidOverlay` | Curse geometry on the seekers' map: Blind Wanderer ring, Plagued Word no-ask circles, Travel Agent radius | `curse`, `geometry` | active, expiring | B | Text in MapSummary | P6 |
| `StationDetailSheet` | Station detail: name, lines, elimination reasons, attached photos, actions | `station`, `reasons`, `actions` | | A (sheet/panel) | Sheet a11y | P6 |
| `PoiDetailSheet` | POI detail: name, category, `CategoryDefinitionCard` (compact), `FeatureProvenance`. No "open in maps app" link: there is no external maps app (V2-1, 02) | `poi`, `category`, `mapVersion` | | A | | P6 |
| `CategoryFeatureList` (renamed from `PoiChecklist`, V2-1) | **Read-only** list of the features that count for a question's category on the pinned map (nothing to agree on), with distances and "show on map" | `category`, `items`, `mapVersion`, `highlight` | | B | List | P4 |
| `RemainingStationsCounter` | "214 of 8,512 stations remain" chip on the seekers' map | `remaining`, `total` | | B | Live region on change (polite) | P6 |
| `ConstraintList` | Constraints feeding elimination (question, implicit, manual, possiblyFalse), each toggleable | `constraints`, `onToggle` | | B | Checkbox list; the list alternative to shading | P6 |
| `ThermometerTracker` | Thermometer in progress: start pin and live distance travelled vs required | `start`, `distanceM`, `targetM`, `accuracy` | travelling, reached, poor GPS | B | Progressbar semantics with text | P4 |
| `StationPicker` | Searchable station list with distance + map (confirm station, Move, Time Trap, Long Shot guess) | `stations`, `origin`, `mode` confirm/move/timeTrap/guess, `deadline` | | A (sheet/panel) | List alternative to map | P6 |
| `AnnotationToolbar` | Seekers' annotation tools: pin, line, polygon, eliminate/focus area, label, station marks | `tool`, `onTool` | | A (placement) | Labels, keyboard shortcuts | P6 |
| `AnnotationLayer` | Renders seekers' shared annotations (seekers only) | `annotations` | | B | Listed in MapSummary | P6 |
| `MapEditorShell` | Map editor container: wizard steps / tabs with status chips, canvas, side panel | `steps`, `current`, `status` | draft, saving, saved, conflict | A (web-first) | Landmarks per region | P6 |
| `FileDropzone` | Import KML/KMZ/GeoJSON (drag and drop or picker) | `accept`, `onFiles` | idle, dragover, parsing, error | A | Button alternative to drag | P6 |
| `TransitSourcePicker` | Choose GTFS feeds / OSM networks and modes for a map | `sources`, `modes` | loading, empty, licence warning | A | List semantics | P6 |
| `AdminLevelMapper` | Map game division levels 1–4 to source levels, with preview and coverage | `levels`, `rules`, `coverage` | | A | Table alternative | P6 |
| `SizeFitIndicator` | Stations/area gauge against S/M/L recommendations | `stations`, `area`, `units`, `size` | fits, outside range | B | Text values | P6 |
| `ValidationList` | Map validation warnings with show-on-map and fix actions | `warnings` | ok, warnings, errors | B | Severity as text | P6 |
| `MapVersionDiff` | Added/removed/renamed stations and POI deltas between versions | `diff` | | B | Table | P6 |
| `QuestionAvailabilityList` (new, r2, from 02) | Per question/category: available, "none on this map" (null) or disabled for this map version, with the reason and the count of features | `items: {questionId, state, count, reason?: Msg}[]` | available, null, disabled | B | List with state as text | P6 |
| `PublishDialog` (new, r2, from 02) | Publish a map version: validation report, `MapVersionDiff`, required changelog note, confirm | `report`, `diff`, `changelog: UserText`, `onPublish` | blocked (errors), ready, publishing, published, failed | A (dialog/side panel) | Dialog semantics; errors listed first | P6 |
| `SandboxControls` (new, r2, from 02) | Draft-map sandbox: simulated player positions, role switch (hider/seeker view), rebuild preview | `positions`, `role`, `onRebuild` | idle, rebuilding, stale preview | A | Positions editable as a list | P6 |
| `TripPatternPicker` (new, r2, from 02) | Pick/confirm the seekers' trip pattern (Transit Line, Data Leak, U-Turn): candidate lines/directions with ordered stop list (pass-through marked) | `patterns`, `suggested`, `onPick` | suggested, confirmed, none found | A (sheet) | Ordered list; stop/pass-through as text | P4 |
| `MapCard` | Map list/gallery tile: thumbnail, name, stations, area, size | `map` | default, locked, draft | B | Single button summary | P3 |
| `OfflinePackManager` | Offline map packs for the whole player map (V2-5): per-map pack rows, size estimate, download/update/delete, "required for this game" badge, Wi-Fi-only setting | §5.9.14 | not downloaded, queued, downloading, paused (no network / Wi-Fi-only), verifying, ready, update available (room pinned a newer version), failed, storage full | A | Progress announced | P6 |
| `OfflinePackProgress` (new, V2-5) | Compact progress for one pack (in lobby readiness, RoomCard, MapCard) | `bytesDone`, `bytesTotal`, `state`, `eta: Temporal.Duration` | as OfflinePackManager | B | `progressbar` with text | P6 |
| `StorageUsageMeter` (new, V2-5) | Device storage used by packs, media cache and game cache, with free space and "clear" actions | `segments` ({kind, bytes}), `free`, `onClear(kind)` | normal, low space warning | B | Values as text; segments listed | P6 |

### 5.8 Native-only surfaces

Built natively in SwiftUI / Jetpack Compose (Glance for widgets) from the
same tokens and the same message catalogs (exported per platform, §4.7), previewed via SwiftUI Previews / Compose Previews and
snapshot-tested (swift-snapshot-testing, Paparazzi or Roborazzi). Shown in the
gallery as imported snapshot images per state.

| Surface | Content |
|---|---|
| iOS Live Activity + Dynamic Island | Hiding period countdown, question answer deadline (hider), "awaiting answer" (seekers), active curse with timer, run clock (hider) |
| Android Live Update / ongoing notification | Same content with `Chronometer`, progress-centric style on Android 16+ |
| Push notification templates (APNs, FCM, Web Push) | Title/body per event, rich actions ("Answer", "View curse"). Privacy-reviewed per role (no hider location data). Text is rendered from the server-side message catalog (codes + params, V2-6), never composed in native code |
| Notification content extension (iOS) / expanded view | Question preview with answer buttons for yes/no questions (optional, v2) |
| Home-screen widget (v2) | Next game day, current run clock |

### 5.9 Deeper specs for key game components

#### 5.9.1 `Countdown`

Shows time remaining to a server-authoritative deadline (D4, D7).

**Props**

| Prop | Type | Notes |
|---|---|---|
| `kind` | `'answer' \| 'photoAnswer' \| 'hidingPeriod' \| 'move' \| 'curse' \| 'cooldown' \| 'freeze' \| 'gameDay' \| 'sniper' \| 'generic'` | Selects default thresholds and announcement copy |
| `basis` | `'game' \| 'wall' \| 'hider'` | Which of 01's three clocks (01 §3.1) the deadline is measured on; defaults per kind (below). Shown in the docs/AT label ("game time"), drives paused rendering |
| `deadline` | `Temporal.Instant` | Server-authoritative; never a client-side duration or epoch number (V2-4) |
| `startedAt` | `Temporal.Instant` | For progress ring |
| `remainingAtPause` | `Temporal.Duration` | Sent by the server while frozen, so a paused timer shows the exact frozen value |
| `pausedAt` / `pausedReason` | `Temporal.Instant` / `'game' \| 'rest' \| 'move' \| 'overdueQuestion'` | Frozen display. Which timers freeze for which reason follows 01 §3.2 exactly, e.g. a pending question deadline is frozen during a Move window (`move`), curse durations and cooldowns are not |
| `size` | `'xl' \| 'l' \| 'm' \| 's' \| 'chip'` | |
| `showRing` | boolean | Circular progress around numerals (`l`, `xl`) |
| `thresholds` | `{attention, urgent, critical}` as `Temporal.Duration` or fraction | Defaults per kind |
| `overdueBehaviour` | `'countUp' \| 'stop'` | Answer deadlines count up (overdue) |
| `announceAt` | `Temporal.Duration[]` | §4.3 |
| `label` | `Msg` | e.g. catalog `countdown.answerWithin` |
| `deliveryPending` | `boolean` | The viewer's own response to this deadline is still in the outbox: shows the urgent "NOT DELIVERED" treatment next to the numerals (§5.9.12) |
| `clock` | Clock | Injected for tests/gallery scrubbing; `now()` returns `Temporal.Instant` |

**States and default thresholds**

| State | Answer (5 min) | Photo (10/20 min) | Hiding period | Visual |
|---|---|---|---|---|
| `scheduled` | — | — | before start | Muted numerals, "starts in" label |
| `normal` | > 2 min | > 5 min | > 10 min | Ink numerals, role-accent ring |
| `attention` | ≤ 2 min | ≤ 5 min | ≤ 10 min | Warning container, clock-alert icon, label "Soon" |
| `urgent` | ≤ 1 min | ≤ 2 min | ≤ 5 min | Danger container, weight pulse 1 Hz, label "Hurry", `haptic.warning` once |
| `critical` | ≤ 15 s | ≤ 30 s | ≤ 1 min | Solid danger background, white numerals, 1 Hz background flash (reduced motion: static) |
| `expired` / `overdue` | past | past | past | Hatched danger, count-up `+1:12`, label "Overdue — hider clock paused" (answer kinds) |
| `paused` | any | any | any | Hatched neutral background, pause glyph, numerals frozen at full ink contrast (never faded — must stay readable), "Paused" label with reason, ring dashed |
| `done` | answered early | | | Checkmark, final time |

**Clock basis per kind** (01 §3.1–3.2; the server sends `basis` with every
deadline, these are the defaults):

| Kind | Clock | Freezes on |
|---|---|---|
| `hidingPeriod`, `answer`, `photoAnswer`, `move`, planning (`generic`) | game | pause, rest; `answer`/`photoAnswer` also during a Move window |
| `curse` (durations), `cooldown`, `freeze` (Long Shot), curse-cost timers, Seabird auto-clear | game | pause, rest (keep running during Move and overdue questions) |
| `sniper`, Hangman 30 s reply | game (rendered as a seconds countdown) | pause, rest |
| `gameDay`, hard-out | wall | never (hard-out); game day end is scheduled wall time |
| Time-trap growth (`TimeTrapMarkerCard`) | hider | pause, rest, Move window, overdue question |

Format: computed from `deadline.since(now)` as a `Temporal.Duration` (balanced
to hours), `m:ss` under 1 h, `h:mm:ss` under 24 h, `Dd hh:mm` beyond; switches
to `h mm` at `size="chip"` with Dynamic Type ≥ 200%. Digits are produced by
`Intl.DurationFormat` (`style: 'digital'`), so locale digits apply. Width is fixed by
reserving the widest string for the current format (tabular digits).

Rendering: ticks aligned to the second boundary of server time (clock offset
from `ClockProvider`, a `Temporal.Duration`). When the client is offline it
keeps ticking from the last known offset and shows a small "offline" glyph,
because the deadline itself doesn't move (R9). Re-renders only the digits. Stops ticking when
off-screen/backgrounded, and is re-derived on foreground.

Look: brand-consistent. Only the ring's progress style (Android look: M3
wavy indicator) adapts.

A11y: `role="timer"`, accessible label "{label}, {long duration} remaining",
announcements at `announceAt`, state changes announced once ("Overdue").

#### 5.9.2 `RunClock`

The hider's hiding time for the current run (D7).

- Displays the **hider clock** (01 §3.1): game clock minus Move windows and
  overdue-question intervals. It always **starts when the hiding period ends**
  (V2-3; there is no setting).
- Props: `elapsed: Temporal.Duration` (derived from event log), `runningSince?:
  Temporal.Instant`, `running`, `pauseIntervals: {start: Temporal.Instant,
  end?: Temporal.Instant, reason}[]`,
  `pauseReason`, `bonuses` (hider only: time bonus cards in hand, Time Traps
  won, curse penalties awarded), `showProjected` (hider: elapsed + bonuses in
  hand), `role`.
- Variants: `hero` (hider home), `compact` (RoleBanner), `seekerView`
  (seekers see elapsed seeking time but **never** the hider's bonus hand).
- States: `notStarted` (during the hiding period; clock not running; shows
  `0:00` and the catalog text "Starts when seeking starts" with the
  hiding-period Countdown),
  `running`,
  `paused(reason)`, `stopped` (found), `doubled` (Seventh Seal applied: shows
  "×2" banner on the pre-curse portion).
- Visual: `hero` variant sits in a `sys.surface.badge` (navy field,
  off-white frame, like the logo) with heavy tabular display numerals and an
  amber "HIDING TIME" banner. Small breakdown line "+18:00 in hand" for the
  hider.
- A11y: "Hiding time 1 hour 12 minutes. Plus 18 minutes of time bonuses in
  hand."

#### 5.9.3 `QuestionCard`

One component renders every question instance; the parent passes the state.

**Anatomy** (`shape.badge` framed card; category styling TC O8): category
band (category colour + glyph in a hexagon + category name in `type.banner` +
cost "DRAW 3 · KEEP 1", visible to both sides), **question sentence as the
title** in heavy uppercase, rulebook-style ("ARE YOU WITHIN **1 KM** OF ME?",
parameter via DynamicUnit), asker + time (`Temporal.Instant` formatted in the
game time zone), optional attachments (location pins for thermometer
start/end; clarifying screenshots are no longer needed because the map
defines what counts, V2-1), "What counts?" link (CategoryDefinitionCard),
deadline Countdown, answer area with `AnswerProvenance` and an
`AnswerExplanationVisual` thumbnail, a **tilted status banner** (§2.5), a
`DeliveryStatus` slot and footer actions.

| State | Who sees it | Display | Actions |
|---|---|---|---|
| `catalog` | Seekers | Template with parameter placeholder, cost, availability, repeat multiplier ("Asked before — costs 2×") | Ask |
| `queued` | Seekers (asker device) | Composed but **not yet delivered**: dashed amber frame, DeliveryStatus "Not sent yet — will send when online". No Countdown, because the deadline starts at server receipt | Cancel, Retry |
| `draft` | Seekers | Parameters being filled, live cost preview, map preview of geometry | Send, Cancel |
| `pending` | Both | Countdown prominent; seekers: "Waiting for answer"; hider: AnswerControls embedded or "Answer" button | Hider: Answer, Veto, Randomize, Cannot answer (when applicable). Seekers: none (the rules have no withdraw, so none is offered) |
| `answered` | Both | Answer shown big (✓ Yes / ✗ No / Closer / Further / Hotter / Colder / photo / place name), `ANSWERED` banner, `AnswerProvenance` ("Computed · map v12", or "Asserted · location stale" with StaleLocationFlag), explanation diagram thumbnail (seekers: result side only), reward (hider only: "Drew 3, kept 1") | View on map, View explanation |
| `answerQueued` | Hider (own device) | Answer chosen but **not delivered**: big red "NOT DELIVERED" treatment next to the Countdown while the deadline runs, then "Will count when received" after it (R9) | Retry now |
| `vetoed` | Both | `VETOED` banner (red), no answer, note "Counts as asked" | — |
| `randomized` | Both | Original card shown struck through with `RANDOMIZED` banner and link to the replacement question (which becomes a new `pending` card) | Jump to new question |
| `timedOut` / `overdue` | Both | Countdown in overdue count-up, banner "Hider clock paused until answered · no cards for this question" | Hider: Answer |
| `cannotAnswer` | Both | "Cannot answer" answer (photo questions in end game, subject not in zone) | — |
| `notWithinReach` | Both | Tentacle: "Not within reach" | — |
| `null` | Both | "No such place on the map" null answer, hider still draws | — |
| `blocked` | Seekers (catalog) | Disabled with reason (Drained Brain ban, Spotty Memory category, small-game tentacle, curse blocking questions) | — |
| `autoVetoed` | Both | Curse of the Void / Gilded Inquiry result (shows which curse) | — |
| `disputed` / `corrected` | Both | Audit badge "Corrected by hider · view history" (D5) | View history |

Variants: `full` (feed/detail), `compact` (history list, ActiveStrip), `mini`
(chip). Brand-consistent. A11y summary (catalog message with params): "Radar
question from Ben, 14:02. Are you within 1 kilometre of me? Answered: No.
Computed from map version 12." Banners are hidden from AT (the state is in the
summary).

#### 5.9.4 `AnswerControls`

Hider-only input attached to a pending question. Since V2-1 the default is
**review and send the computed answer**, not choosing one.

Prop `mode: 'computed' | 'asserted' | 'trickster'` (requested by 03):
`computed` embeds `ComputedAnswerPanel` with only the proposed answer
sendable. `asserted` is entered when location is stale or missing: all
options are shown, `StaleLocationFlag` is attached and the answer is flagged
to seekers. `trickster` is hider-only while Trickster has uses left and
reveals `TricksterOverride`. Photo questions ignore `mode` (always human).
Other props: `question`, `proposal`, `locationState`, `hand` (for
Veto/Randomize), `deadline: Temporal.Instant`, `delivery`.

| Answer type (by category) | Default controls | Override possible when |
|---|---|---|
| Yes/No (matching, radar) | `ComputedAnswerPanel` with the proposed answer as one `hero` "SEND: YES" button (`hold`/`twoStep` per preference) and an explanation diagram | Trickster active, or location stale/missing (then both Yes and No are shown and the answer is flagged asserted) |
| Closer/Further (measuring) | Same, with the measuring buffer diagram | same |
| Hotter/Colder (thermometer) | Same, with the bisector diagram (rulebook red/blue) and the seekers' start/end pins | same |
| Place (tentacle, "which X") | Proposed nearest feature within reach, or "Not within reach", with the tentacle region diagram | same |
| Null (no such feature on the map) | Computed automatically ("No museum on this map"); shown as the proposed answer | never (map fact) |
| Photo | Human: camera-first capture (PhotoCapture), gallery pick, aspect-ratio check, EXIF stripped, resumable upload, "Cannot answer" secondary | always human |
| Powerup alternatives | Veto / Randomize buttons appear only if in hand (tertiary row) with card thumbnails | — |

States: computing, ready, submitting, submitted, error (retry), **queued
offline**. A queued answer shows `DeliveryStatus` in its urgent form while
the deadline is running ("NOT DELIVERED · 1:12 left"), because the server
judges by receipt time (R9, V2-5). Offline computation: if the client has the
offline pack and the question geometry, it can show a **local preview** of
the computed answer labelled "Preview · will be confirmed by server". The
server's computation is the one that's sent (05/02 decide whether local
preview ships in v1). A11y: answer buttons have full catalog labels ("Send
answer: Yes"); confirmation announced.

#### 5.9.5 `HiderCard`

| Prop | Type |
|---|---|
| `card` | catalog card (type, name, text, size values, casting cost, expansion flag) |
| `size` | game size (selects values; others shown greyed when `showAllSizes`) |
| `units` | for DynamicUnit in texts |
| `state` | `deck` (face-down), `drawn` (face-up in picker), `selected`, `inHand`, `playable`, `notPlayable` (with reason, e.g. "needs 2 other cards to discard", "another curse is blocking questions", "not during end game"), `playing`, `played`, `discarded`, `duplicatedAs` |
| `density` | `full` (detail), `hand` (portrait mini card), `thumb` (chip-sized), `listRow` (accessibility layout) |
| `expansion` | shows a small "EXP" corner tag |

Visuals per type (structure fixed, colours/ornament per §2.2.5, TC O7): all
cards are `shape.badge` with an off-white frame and an uppercase display
title. **Time bonus**: amber field, huge minute value for the current size
("+6 MIN"), S/M/L strip at the bottom like the printed triple. **Powerup**:
blue field, powerup glyph in a hexagon, short effect text. **Curse**: navy
field, signal-red header band with the curse name, effect text, boxed
"CASTING COST" area at the bottom, durations/values as SizeValue.
`illustration` slot: official card art if the product owner supplies scans
(V2-12), else the type glyph. **Face-down back**: the logo-style navy badge
with the hexagon emblem (official back once confirmed, TC O7).

A11y: one element with summary + custom actions (Details, Play/Cast, Discard).
Non-playable cards explain why.

#### 5.9.6 `DrawKeepPicker`

Implements "draw N keep K" after an answered question, triple/double rewards
(Soothsayer, repeat costs drawn as *separate* rounds), Overflowing Chalice
(+1 draw), Divine Blessing (keep all), Empty Mind (search deck, choose 3).

- Props: `drawn: Card[]`, `keep: number`, `round {index, total}` (e.g. "Round
  2 of 3"), `handLimit`, `hand`, `mode` normal/keepAll/searchDeck, `onConfirm(keptIds)`.
- Flow: cards animate in face-down → flip → tap to select (selected lifts,
  checkmark, counter "1 of 1 kept") → Confirm (disabled until exactly K selected).
- Hand overflow: if confirming would exceed the limit, the picker leads
  straight into a "Hand full — play or discard N" step embedded in HandTray
  (rule: immediately play or discard).
- Layout: fan for ≤ 5 cards on compact; horizontal scroll snap for > 5;
  grid on expanded; list at accessibility font sizes.
- States: dealing, choosing, confirming, overflow, done; server-error retry.
- A11y: cards are a multi-select group with "Keep" toggles; the counter is a
  live region.

#### 5.9.7 `HandTray`

- Props: `cards`, `limit` (6 + expansions, ∞ for Open Mind/Sniper), `layout`
  fan/grid/list, `docked` (collapsed strip at the bottom of hider screens) /
  `expanded` (sheet), `bonusTotal` (sum of time bonuses for the current size,
  incl. Duplicate potential).
- **Limit indicator:** slot pips "5 / 6" with empty card outlines; at limit
  the pips turn warning; over limit (transient) → danger banner "Discard 1 to
  continue" and the tray locks other actions until resolved.
- Shows `+42 min in hand` (hider only).
- Sort: by type then value; user can reorder (drag with "Move left/right"
  alternative).
- Platform: docked tray sits above the TabBar/NavigationBar; on iOS look it
  respects the floating tab bar's inset.
- A11y: "Hand, 5 of 6 cards. 42 minutes of time bonuses."

#### 5.9.8 `CurseCard` (active)

Tracks a cast curse (D5).

| Region | Content |
|---|---|
| Header | Sigil, curse name, cast by / at, `blocking` badge if it blocks questions or transit (only one may be active — rules) |
| Effect | Effect text for current size/units (SizeValue/DynamicUnit), with rules clarification disclosure |
| Casting cost record | How the cost was paid (discarded cards as thumbnails, photo evidence, die result) |
| Clear condition | Checklist-style condition ("Take a photo of a more expensive car"), evidence slot (photos/videos posted in feed get linked) |
| Timers | Duration Countdown (Right Turn, Jammed Door, Express Route…), cooldown Countdown (Hangman 10 min, Jammed Door door retry, Shrewd Critic wait), freeze Countdown (Long Shot) |
| Counters | e.g. "Questions affected 1 of 3" (Void, Chasm, Chalice, Trickster), "Losses 1 of 2" (Hangman), "Oracle streak 2 of 3" |
| Penalty | Penalty bonus if triggered (egg cracked, lemon fell, water abandoned, souvenir lost): hider-side "Award bonus" action, seekers-side "Report" action |
| Actions | Seekers: "Mark cleared" (submit evidence), "Report penalty"; Hider: "Confirm cleared", "Dispute", "Undo cast" (audit) |

Computed conditions (V2-1): clear or penalty conditions that the map can
decide (e.g. Bridge Troll "under a bridge", Seabird "within 3 m of a body of
water", Curious Explorer "in a museum") show a `computed` ChecklistItem with
provenance. Physical conditions stay evidence-based.

States: `casting` (pending cost), `castQueued` (cast sent but not yet
acknowledged, e.g. the connection dropped mid-send; no effect yet. Casting is
online-only, 01 §8.6, so [Cast] is disabled while offline), `active`, `active-blocking`, `awaitingVerification`,
`cleared`, `expired` (time-based end), `autoCleared` (e.g. Seabird after time,
Hangman timeout), `penaltyAwarded`, `cancelled` (undo). Seekers' version uses
the danger-tinted "curse" presentation, the hider's version shows the same
card with "you cast this". Variants `full`, `compact` (ActiveStrip), `feed`.

#### 5.9.9 `CurseCastFlow`

Wizard in a large Sheet, FlowStepper progress:

1. **Choose** curse from hand (non-castable ones show reasons: blocking curse
   active, end game, conditions).
2. **Pay cost**: depending on cost type — choose cards to discard
   (with constraint checks: "2 cards", "a time bonus", "≥ 20 min of time
   bonuses", "a powerup", Discard Me covers discard costs), perform physical
   task (photo/video capture), roll die (DiceRoller with manual entry and
   "no effect" outcome), check a map condition ("Seekers are within 300 m of
   a body of water": **computed** from the map and the seekers' locations,
   shown as pass/fail with provenance; asserted only if seeker locations are
   stale), enter a number
   (rock count, push-ups, distance).
3. **Parameters** (if any): e.g. Drained Brain: pick three questions in
   different categories; Gilded Inquiry: secretly pick one question (stays
   private); Travel Agent: pick a place on the map; Passenger Princess: pick
   a seeker.
4. **Review**: final card as seekers will see it.
5. **Cast** via HoldToConfirm → card slams into feed.

Step states: valid, invalid (reason), pending-upload. Back navigation keeps
choices. Cancel before Cast leaves no trace (no server intent sent until
Cast, except uploads which are discarded).

#### 5.9.10 `ActiveStrip`

A persistent, compact strip under the RoleBanner on in-game screens (feed,
map) showing what demands attention:

- Slot 1: pending question (category icon + short text + TimerChip) or
  "No pending question — you can ask" (seekers) / nothing (hider).
- Slot 2…n: active curses (sigil + name + TimerChip or "until cleared"),
  blocking curse first; Move timer; freeze; Time traps count (hider).
- Overflow: "+2" opens a sheet listing all.
- Tap → scrolls feed to the card / opens detail.
- States: empty (collapses to 0 height), one item, many, urgent (item in
  urgent timer state gets danger outline).
- A11y: landmark "Active items", each item a button with full summary.

#### 5.9.11 `ScoreBoard` and `RunSummary`

- `ScoreBoard`: teams ranked by best single run (D2), per-team row with best
  run time, runs played / remaining, winner crown glyph at game end; current
  run row shows "in progress" without revealing hider bonuses to seekers.
- `RunSummary` / `ScoreBreakdown`: hiding time, pauses excluded (with list),
  time bonus cards in hand (each card thumb + value), Duplicate copy, Tiny Home
  +50%, percentage bonuses (computed on time excluding other bonuses), awarded
  penalties, Time Traps triggered, Seventh Seal doubling, **final score**
  counted up; reveal of hiding zone and spot on a MiniMap (D6c); questions
  asked count, curses cast. Tabular alignment of numbers, sum line.
- A11y: breakdown as a table with header cells.

#### 5.9.12 `DeliveryStatus`, `OutboxSheet`, `SyncStatusIndicator` (V2-5)

The client keeps an outbox of intents with idempotency keys (05). These
components make its state visible everywhere.

**`DeliveryStatus` props**

| Prop | Type | Notes |
|---|---|---|
| `state` | `'queued' \| 'sending' \| 'delivered' \| 'failed'` | `delivered` = the **server** acknowledged receipt (the moment that counts for deadlines, R9). Read receipts by the other side are out of scope |
| `queuedAt` | `Temporal.Instant` | Shown as "queued 3 min ago" |
| `deadline` | `Temporal.Instant?` | If set and in the future, the status is **urgent** |
| `attempts`, `nextRetryAt` | `number`, `Temporal.Instant` | "Retrying in 10 s" |
| `variant` | `'inline' \| 'badge' \| 'block'` | inline under a bubble, badge on a chip, block inside a card |
| `onRetry` | `() => void` | Visible "Retry now" (also when auto-retry is pending) |

**Visual ladder** (each step adds signal, never colour only):

| Situation | Treatment |
|---|---|
| `sending` (< 2 s) | Nothing extra (avoid flicker) |
| `queued`, no deadline (chat, reactions) | Small clock-arrow glyph + "Not sent yet" in `sys.status.pending`; bubble gets a dashed outline |
| `queued`, deadline running (answer, curse cast cost evidence, Long Shot guess, Sniper photo) | **Block** in `sys.status.pendingUrgent`: red band "NOT DELIVERED", the deadline Countdown next to it, a "Retry now" hero button, and the sentence "The server counts this when it receives it." Also mirrored in `ConnectionStatusBanner` (offline-with-urgent) and `ActiveStrip` |
| `queued`, deadline passed | Red outline stays, text switches to "Will count when received — late" |
| `failed` (rejected by server, e.g. stale intent after reconciliation) | Danger block with the server error rendered from its code + params (V2-6) and a "What happened?" detail |
| `delivered` | Check glyph for 2 s, then quiet |

`OutboxSheet` lists queued items with these same statuses (urgent first).
`SyncStatusIndicator` summarises (synced / syncing / pending n / offline /
error) and opens the sheet. After reconnecting, **reconciliation results**
that changed something the user saw (e.g. "Your question was not sent: the
hider started a Move while you were offline") appear as `SystemEventMessage`
items with the `reconciled` variant, never silently. A longer gap produces one
`catchUp` summary at the reconnect point in the feed.

Gallery: the **connectivity** toolbar (online / flaky / offline) plus the
scenario player (§6.5 "answer queued in a tunnel, delivered 40 s before the
deadline", "delivered 20 s late") drive these stories.

#### 5.9.13 `ComputedAnswerPanel` and `AnswerExplanationVisual` (V2-1)

**`ComputedAnswerPanel` props:** `question`, `proposal` (`{answer,
mapVersion, computedAt: Temporal.Instant, locationFixAt: Temporal.Instant,
accuracyM, features: FeatureRef[]}`), `locationState` fresh/stale/missing,
`trickster?: {usesLeft}`, `onSend(answer, {asserted?, tricksterOverride?})`.

Layout (top to bottom): the question title (uppercase), the **proposed answer**
as a big banner ("YES — YOU'RE INSIDE"), `AnswerExplanationVisual` (full), an
`AnswerProvenance` line, then the actions: one hero "Send" button with the
proposed answer. Secondary: Veto/Randomize when in hand. Hider-only:
`TricksterOverride` when available.

| `locationState` | Behaviour |
|---|---|
| `fresh` (fix usable: age ≤ `FIX_MAX_AGE` = 60 s and accuracy ≤ `FIX_MAX_ACCURACY` = 50 m, constants owned by 02 §4.2.1) | Only the proposed answer can be sent (plus Trickster). If the computation is `borderline` (accuracy circle crosses the decision boundary, 01 §4.7), a hider-only hint "Close to the boundary — refresh for a better fix" is shown; the answer from the sent fix is binding and seekers never see `borderline` |
| `stale` | Proposal shown with `StaleLocationFlag` ("based on your location 6 min ago"). The hider can **refresh location** (primary) or **assert** an answer (both options shown). An asserted answer is flagged to seekers |
| `missing` | No proposal; hider asserts with both options; flagged |

**`AnswerExplanationVisual`** draws the rulebook diagram (O2) for this
question on a MiniMap/MapView crop: border outline, dashed radius, black star
at the seekers' ask point, black dots for the features involved, regions
filled with `map.diagram.*` and labelled in uppercase ("HIDER IS HERE" for
the hider; for seekers "HIDER IS IN THIS AREA", the result side only). The
hider's own position is drawn **only in the hider view** (`HiderPrivate`
data, D6). Text alternative: a catalog sentence ("You are 0.8 km from the
seekers, inside the 1 km radius").

**`TricksterOverride`:** a hider-only disclosure, "Use Trickster (1 of 3
left)", that reveals the alternative answers. Sending one shows a private
confirmation and marks the card on the hider side only ("Trickster used").
Seekers know Trickster was cast (the curse is cast openly with a photo), so
**every** answer in its three-question window shows the same provenance on
the seeker side, "Trickster active — may be false" (`AnswerProvenance`
`tricksterWindow`, replacing the "Computed" badge for those answers), whether
or not the hider lied. Seekers can't tell which answer was the lie. The
actual override is revealed at run end (01 §4.8).

#### 5.9.14 `OfflinePackManager` (V2-5)

Props: `packs: {mapId, mapName: UserText, version, bytes, state,
bytesDone, updatedAt: Temporal.Instant, requiredBy?: RoomRef[]}[]`,
`freeBytes`, `wifiOnly`, `autoUpdateForUpcomingGames`, actions `download`,
`pause`, `resume`, `delete`, `update`.

- One row per player map with `OfflinePackProgress`, size (`formatBytes`),
  version, and a "Required for: Zurich Saturday" badge when an upcoming or
  live room pins it.
- Lobby readiness (03) uses `ChecklistItem` with an embedded
  `OfflinePackProgress` ("Offline map: 64% · 120 MB left").
- States as in §5.7; "storage full" links to `StorageUsageMeter`.
- Downloads resume after network loss and app restarts (per 05). The UI never
  shows "failed" for a pause caused by losing the network; it shows
  "Waiting for network" / "Waiting for Wi-Fi".
- A11y: progress announced at 25% steps and on completion.

#### 5.9.15 Curation components (V2-1)

Map curation is a first-class authoring experience (02). The building blocks
are `StationCurator` (container), `CurationQueueItem`, `FeatureProvenance`,
`BulkActionBar` and `CategoryDefinitionEditor`.

- **Review queue layout** (web-first, expanded window): list of
  `CurationQueueItem`s on the left (filter chips by reason and category,
  counts), map on the right highlighting the selected item, and a detail panel
  with `FeatureProvenance`. On compact windows: list → detail sheet.
- **Item anatomy:** feature name (UserText), category hexagon, reason tag
  ("Ambiguous tag", "Possible duplicate of …"), source tags in mono, mini-map,
  decision buttons Include / Exclude / Merge… / Later, with keyboard shortcuts
  on web. A decided item collapses with an undo action for 10 s.
- **Bulk:** multi-select via checkboxes (never drag-select only), and
  `BulkActionBar` shows "12 selected: Include · Exclude · Set category ·
  Later". Destructive bulk actions use a two-step confirm with the count.
- **Provenance:** every feature shows where it came from and every curation
  decision (who, when, which version), so players reading `MapRulesView` can
  trust it.
- **Definitions:** `CategoryDefinitionEditor` writes the player-facing
  definition shown in `CategoryDefinitionCard` / `MapRulesView`. Its preview
  shows how many features match and examples in and out.

#### 5.9.16 Auth components (V2-7)

- **Sign-in screen composition (03):** `PasskeyPrompt` (primary,
  "Continue with passkey"), `SocialSignInButton` × 2 (Apple, Google), and
  "Continue with email" leading to `EmailOtpVerification`. No phone option in
  v1. `PhoneInput` stays specified for later.
- **`EmailOtpVerification`:** the account is unusable until verified
  (V2-7). It supports the code (`CodeInput`, 6 digits, autofill/paste) and,
  as an alternative, a magic link that opens the app (deep link). The
  "Resend" cooldown uses `TimerChip` with `Temporal.Instant`.
- **`PasskeyPrompt` (`mode=upgrade`):** shown after email sign-up to add a
  passkey. Skippable, and re-offered later in Settings.
- All copy, including provider-mandated button labels ("Sign in with
  Apple"), comes from the catalog. Apple's and Google's button artwork rules
  override our brand styling for these buttons.

### 5.10 Name reconciliation

`02_maps.md` §9 and `03_app_layout_and_flows.md` §11 proposed component names
independently. This inventory is canonical (PLAN.md R6); 02 and 03 now use the
canonical names. Components marked *(new)* were genuinely missing and have been
added to the tables above (and to the build order in §7). Renamed in 04:
`OnboardingStepper` → `FlowStepper` (it now serves every multi-step flow).
Revision 2 renamed `PoiChecklist` → `CategoryFeatureList` (read-only, V2-1)
and removed the "app estimate" hint concept. Rows marked *(r2)* were added or
changed in revision 2, including the requests from the revised 03.

| Name used in 02/03 | Used in | Canonical component (+ variant/prop) |
|---|---|---|
| `MapView` | 02, 03 | `MapView` (renders through 05's `MapSurface`) |
| `MapControls` | 02 | `MapControls` |
| `MapScaleBar` | 02 | `MapControls` (`controls` includes `scale`, units-aware) |
| `MapAttribution` | 02 | `MapAttribution` (new) |
| `MapLegend` | 02 | `MapLegend` |
| `LayerToggle`, `LayerPanel`, `MapLayerToggle` | 02, 03 | `LayerToggle` |
| `SeekerViewToggle` | 02 | `LayerToggle` (hider-only item "Seekers' view") |
| `MapStatusBanner` | 02 | `Banner` (placed over `MapView`; offline/offline-pack/stale/paused tones) |
| `MapBottomSheet`, `StatusSheet` | 02, 03 | `Sheet` (`persistent`) |
| `StationMarker`, `StationLabel`, `TimeTrapMarker` | 02, 03 | `StationMarker` (label is zoom-dependent; `state=timeTrap` + `timeTrapValue`) |
| `StationDetailSheet` | 02 | `StationDetailSheet` (new) |
| `PoiMarker` | 02 | `POIMarker` |
| `PoiDetailSheet` | 02 | `PoiDetailSheet` (new) |
| `PoiChecklist` | 02 | `CategoryFeatureList` *(r2; read-only list of what counts on the pinned map)* |
| `PlayerMarker` | 02, 03 | `PlayerMarker` |
| `PlayerTrail` | 02 | `PlayerTrail` (new) |
| `ZoneCircle` | 02, 03 | `ZoneCircle` |
| `HidingSpotPin`, `PinMarker`, `AnchorPinEditor` | 02, 03 | `PinMarker` (new; `variant=hidingSpot` / `askAnchor` with `draggable` / …) |
| `ExclusionZoneOverlay`, `BorderOverlay` | 02 | `BorderLayer` (new; `variant` border/exclusion) |
| `AdminDivisionOverlay` | 02 | `AdminDivisionLayer` |
| `QuestionGeometryOverlay`, `QuestionOverlay` | 02, 03 | `QuestionGeometryOverlay` |
| `RadarCircle`, `ThermometerOverlay`, `VoronoiOverlay`, `MeasuringOverlay`, `TentacleOverlay`, `DivisionMatchOverlay` | 02 | `QuestionGeometryOverlay` (`variant` radar / thermometer / voronoi / measuring / tentacle / divisionMatch) |
| `EliminationMask`, `EliminationOverlay` | 02, 03 | `EliminationMask` |
| `RemainingStationsCounter` | 02 | `RemainingStationsCounter` (new) |
| `ConstraintList` | 02 | `ConstraintList` (new) |
| `CurseAidOverlay` | 02 | `CurseAidOverlay` (new) |
| `ThermometerTracker`, `ThermometerMeter` | 02, 03 | `ThermometerTracker` (new) |
| `StationPicker`, `MovePicker`, `TimeTrapPlacer` | 02, 03 | `StationPicker` (new; `mode` confirm / move / timeTrap / guess) |
| `ZoneWarningBanner`, `EndGamePrompt`, `InlineNotice` | 02, 03 | `Banner` (tone; `actions` for the end-game-started spot confirm/correct) |
| `AnswerHintCard`, `QuestionAnswerSheet`, `AnswerButtons` | 02, 03 | `AnswerControls` (`mode` computed/asserted/trickster; embeds `ComputedAnswerPanel`; inside a `Sheet`) *(r2)* |
| `PlacePicker` | 03 | `AnswerControls` (`type=place`); subject field of `QuestionComposer` |
| `CurseConditionChecklist`, `CurseCastSheet` | 02 | `CurseCastFlow` (check step built from `ChecklistItem` with `status` pass/fail/unknown) |
| `DistanceReadout` | 02 | `DynamicUnit` / `formatDistance` (units from `GameContext`, V2-2) in `KeyValue` |
| `DistanceInput` | 03 | `Slider` (radar "Choose", with stepper buttons and unit) |
| `AnnotationToolbar` | 02 | `AnnotationToolbar` (new) |
| `AnnotationLayer` | 02 | `AnnotationLayer` (new) |
| `RulerTool` | 02 | `MeasureTool` |
| `PrintMapExport` | 02 | `Menu` action ("Download printable map") |
| `MapEditorShell` | 02 | `MapEditorShell` (new) |
| `BorderEditor`, `ExclusionZoneEditor`, `GeoEditTool`, `MapEditorToolbar` | 02, 03 | `BorderEditor` tools (`target` border/exclusion; `mode=segment` for line include/exclude) |
| `AdminAreaSearch` | 02 | `SearchField` (with suggestions) |
| `FileImportDropzone` | 02 | `FileDropzone` (new) |
| `TransitSourcePicker` | 02 | `TransitSourcePicker` (new) |
| `ModeFilterChips` | 02 | `Chip` (filter variant, group) |
| `StationListPanel`, `StationMergeTool`, `PoiCategoryPanel` | 02 | `StationCurator` (`kind` station/poi; merge mode) |
| `AdminLevelMapper` | 02 | `AdminLevelMapper` (new) |
| `SizeFitIndicator` | 02 | `SizeFitIndicator` (new) |
| `ValidationList` | 02 | `ValidationList` (new) |
| `BuildProgress` | 02 | `ProgressBar` with step labels |
| `MapVersionDiff` | 02 | `MapVersionDiff` (new) |
| `MapCard` | 02, 03 | `MapCard` (new) |
| `ShareMapSheet` | 02 | `Sheet` + `ShareLink` |
| `ForkButton` | 02 | `Button` |
| `OfflinePackManager`, `DownloadSizeEstimate` | 02 | `OfflinePackManager` (new; includes the size estimate) |
| `QuestionHistoryList` | 02 | `QuestionHistory` |
| `AppShell`, `GameShell`, `SplitView` | 03 | `AppShell` (`variant=game` with role-aware tabs and ActiveStrip slot; `secondary` for web multi-pane) |
| `TabBar`, `NavigationBar`, `NavigationRail`, `TopBar` | 03 | same names |
| `Sheet`, `Dialog`, `SegmentedControl`, `Skeleton`, `EmptyState`, `ErrorState`, `Spinner`, `Toast`, `Badge`, `Chip` | 03 | same names |
| `FullScreenTakeover` | 03 | `FullScreenTakeover` (new) |
| `Stepper` (flow header) | 03 | `FlowStepper` (renamed from `OnboardingStepper`) |
| `NumberStepper` | 03 | `Stepper` |
| `Breadcrumbs` | 03 | `Breadcrumbs` (new) |
| `ListRow` | 03 | `ListItem` |
| `SectionHeader` | 03 | `ListSection` (`header`) |
| `ReturnToGameBar` | 03 | `ReturnToGameBar` (new) |
| `ConnectionBanner` | 03 | `ConnectionStatusBanner` |
| `ActiveStrip` | 03 | `ActiveStrip` |
| `Countdown`, `DeadlineTimer` | 03 | `Countdown` (`kind=answer` / `photoAnswer`, `basis=game`) |
| `GameDayTimer`, `RunClock` | 03 | same names |
| `ProgressMeter` | 03 | `ProgressBar` |
| `LocationSharingPill` | 03 | `LocationSharingPill` (new) |
| `LockState` | 03 | `EmptyState` (`variant=locked`) |
| `CoachMark` | 03 | `CoachMark` (new) |
| `Button`, `IconButton`, `TextField`, `TextArea`, `CodeInput`, `Checkbox`, `RadioGroup`, `Select`, `SearchField`, `DateTimePicker` | 03 | same names |
| `PhoneInput` | 03 (r1) | `PhoneInput`: **dropped from v1** (V2-7), spec kept for later *(r2)* |
| `ExtendedFAB` | 03 | `FAB` (extended) |
| `OtpInput` | 03 | `CodeInput` (digits) inside `EmailOtpVerification` *(r2: email code, no SMS)* |
| `ChecklistItem`, `ReadinessRow`, `DiagnosticsRow` | 03 | `ChecklistItem` (new; `status` + `action` "Fix") |
| `Toggle` | 03 | `Switch` |
| `TimeZonePicker` | 03 | `Select` (searchable, time zones) |
| `AvatarPicker` | 03 | `MediaPicker` + `Avatar` |
| `QuestionPicker` | 03 | `QuestionCatalog` (pick mode) |
| `CategoryRow` | 03 | `QuestionCategoryTile` |
| `QuestionRow` | 03 | `QuestionCard` (`state=catalog`, `compact`) |
| `CostSummary` | 03 | `QuestionComposer` (`costPreview`) |
| `QuestionCard`, `CurseCard`, `DiceRoller`, `CoinFlip`, `HangmanBoard`, `RoleBanner`, `SizePill`, `Avatar`, `MediaViewer` | 03 | same names |
| `AnswerChip` | 03 | `AnswerSummary` |
| `PlayingCard` | 03 | `HiderCard` |
| `CardSelectGrid` | 03 | `CardSelectGrid` (new) |
| `DrawPicker` | 03 | `DrawKeepPicker` |
| `HandView` | 03 | `HandTray` |
| `CooldownList` | 03 | `CooldownList` (new) |
| `Counter` | 03 | `Badge` (count) / `CurseCard` counters region |
| `EvidenceCapture` | 03 | `EvidenceCapture` (new) |
| `PhotoCapture` | 03 | `PhotoCapture` (new) |
| `ActivityTimer` | 03 | `ActivityTimer` (new) |
| `ScoreBreakdown` | 03 | `RunSummary` / `ScoreBreakdown` |
| `ScoreboardRow` | 03 | `ScoreBoard` (row) |
| `RunTimelineItem` | 03 | `RunTimeline` (item) |
| `HidingOrderList` | 03 | `HidingOrderList` (new) |
| `TeamColumn` | 03 | `LobbyTeamBoard` (team column) |
| `PlayerChip` | 03 | `PlayerRow` (compact) |
| `RuleReference` | 03 | `RulesSnippet` (in a `Sheet`) |
| `UnitValue` | 03 | `DynamicUnit` |
| `FeedList`, `MessageBubble`, `MediaMessage`, `VoiceMessage`, `VoiceRecorder`, `ReactionBar`, `Composer` | 03 | same names |
| `LocationMessage` | 03 | `LocationPinMessage` |
| `SystemMessage` | 03 | `SystemEventMessage` |
| `ChannelSwitcher` | 03 | `SegmentedControl` (dropdown `Select` in the web feed column) |
| `ShareButton` | 03 | `ShareLink` |
| `QrCode` | 03 | `InviteQR` |
| `QrScanner` | 03 | `QrScanner` (new) |
| `InstallPrompt` | 03 | `PermissionPrimer` (`kind=pwaInstall`) |
| `PermissionPrimer` | 03 | `PermissionPrimer` |
| `LiveGameCard`, `RoomCard` | 03 | `RoomCard` (new; `variant` live/upcoming/past) |
| `ShareResultImage` | 03 | `ShareResultImage` (new) |
| `DeliveryStatus` | 03 (r2) | `DeliveryStatus` *(r2; states queued/sending/delivered/failed, urgent under deadline)* |
| `OutboxIndicator`, `PendingBadge` | 03 (r2) | `DeliveryStatus` (`variant=badge`) / `SyncStatusIndicator` *(r2)* |
| `OutboxList`, `PendingSheet` | 03 (r2) | `OutboxSheet` *(r2)* |
| `SyncBadge`, `SyncState` | 03 (r2) | `SyncStatusIndicator` *(r2)* |
| `UploadProgress` | 02, 03 | `ResumableUploadProgress` *(r2)* |
| `ZonedTime` | 03 (r2) | `ZonedTime` *(r2)* |
| `MapRuleEntry` | 03 (r2) | `CategoryDefinitionCard` (`variant=row`) *(r2)* |
| `MapRulesScreen`, `MapRules` | 02, 03 (r2) | `MapRulesView` *(r2)* |
| "This question uses" block | 03 (r2) | `QuestionComposer` `usesFeatures` (renders `CategoryFeatureList` compact) *(r2)* |
| `RunClock` `notStarted` | 03 (r2) | `RunClock` state `notStarted` *(r2)* |
| `CatchUpSummary` | 03 (r2) | `SystemEventMessage` (`variant=catchUp`) *(r2)* |
| `ComputedAnswer`, `AnswerProposal`, `AnswerExplanation` | 02, 03 (r2) | `ComputedAnswerPanel` + `AnswerExplanationVisual` *(r2)* |
| `ProvenanceLine`, `MapVersionTag` | 02, 03 (r2) | `AnswerProvenance` *(r2)* |
| `StaleLocationBadge` | 02, 03 (r2) | `StaleLocationFlag` (answers) / `PlayerMarker` `stale` (map) *(r2)* |
| `TricksterToggle` | 03 (r2) | `TricksterOverride` *(r2)* |
| `ReviewQueue`, `ReviewQueueItem` | 02 (r2) | `StationCurator` (queue) + `CurationQueueItem` *(r2)* |
| `FeatureSourceInfo`, `ProvenancePanel` | 02 (r2) | `FeatureProvenance` *(r2)* |
| `BulkActions` | 02 (r2) | `BulkActionBar` *(r2)* |
| `CategoryRulesEditor` | 02 (r2) | `CategoryDefinitionEditor` *(r2)* |
| `OfflinePackRow`, `PackDownloadProgress` | 02, 03 (r2) | `OfflinePackProgress` *(r2)* |
| `StorageUsage` | 03 (r2) | `StorageUsageMeter` *(r2)* |
| `EmailCodeScreen`, `VerifyEmail` | 03 (r2) | `EmailOtpVerification` *(r2)* |
| `PasskeyButton`, `PasskeySetup` | 03 (r2) | `PasskeyPrompt` *(r2)* |
| `AppleButton`, `GoogleButton` | 03 | `SocialSignInButton` (`provider`) *(r2)* |
| `NativeTabs`, `NavStack`, `Screen` | 03, 05 (r2) | `AppShell` / `TabBar` (iOS: native `UITabBar` via `NavChrome`; else drawn) + `StackScreen` *(r2, §3.5)* |
| `CurationQueue` | 02 (r2) | `StationCurator` (queue mode) + `CurationQueueItem` + `BulkActionBar` *(r2)* |
| `FeatureProvenanceSheet` | 02 (r2) | `FeatureProvenance` inside a `Sheet` *(r2)* |
| `MapRulesPage` | 02 (r2) | `MapRulesView` *(r2)* |
| `SyncStatus` | 02 (r2) | `DeliveryStatus` (per item) / `SyncStatusIndicator` (global) *(r2)* |
| `QuestionAvailabilityList`, `PublishDialog`, `SandboxControls`, `TripPatternPicker` | 02 (r2) | same names, added to §5.7 *(r2)* |
| `TopAppBar` | 03 | `TopBar` (Android look) |

---

## 6. The component gallery app

### 6.1 What it is

A standalone app in the monorepo (`apps/gallery`) that documents and demos
every `@jetlag/ui` component, `@jetlag/tokens` token and pattern, and is the **gate** for screen
work (D11). It is deployed:

- on every PR as a preview URL (web gallery),
- as an internal build of each native app ("Gallery" flavour / scheme or a
  per 05 §12) for on-device review (TestFlight internal
  group, Play internal testing track),
- as a static site on `main` (`gallery.<domain>`). Licensing is ignored for
  now (V2-12); access control for the public gallery is a product choice, not
  a legal one.

### 6.2 Gallery content structure

```
Foundations/  Colour · Type · Spacing · Radii · Elevation · Icons · Motion · Haptics · Sound · Themes
Primitives/   Button · IconButton · TextField · CodeInput · … (one page each)
Game/         SizePill · DynamicUnit · Countdown · RunClock · QuestionCard · AnswerControls · HiderCard · …
Map/          MapView · markers · overlays · controls · BorderEditor
Patterns/     Hold-to-confirm · Permission priming · Offline & outbox · Computed answer review · Map rules · Curation queue · Hand overflow · Curse casting · Pause & resume · Navigation hosts
Native/       Live Activity · Live Update · Notifications (snapshot imports)
Screens/      Composed screen mocks with fixtures (owned by app teams, built only from components)
Playground/   Scenario player: scripted game timelines (§6.5)
```

### 6.3 What each component page must show

| Section | Content |
|---|---|
| Overview | Purpose, when to use / when not to, status badge (draft/beta/stable), owner, version |
| Anatomy | Annotated diagram of parts and tokens used |
| Props | Auto-generated table from types (default values, descriptions) |
| Matrix story | All variants × states in one grid (the VR baseline) |
| Platform triptych | iOS / Android / Web frames side by side (§3.4) |
| Themes | Light / Dark / Sunlight, role hider/seeker/neutral |
| Messages | Message keys used by each prop with review status; switcher catalog / short / long / pseudo / rtl (§4.7) |
| RTL & locales | `ar` RTL, `de` long words, `ja`, pseudo-locale |
| Font scale | 100 / 135 / 200 / 310% (accessibility layouts visible) |
| Density | Default and Glove |
| Reduced motion | Toggle with side-by-side motion previews |
| Interactive controls | Args panel for all props (text args are message pickers, not free text); clock scrubber (Temporal) for time-based components; game context controls (units, time zone, size); connectivity (online/flaky/offline) |
| Accessibility | axe results, expected screen-reader transcript (written, reviewed on device), keyboard map, target-size overlay, greyscale and CVD simulation |
| Interaction tests | Play functions (e.g. hold-to-confirm completes; DrawKeepPicker can't confirm with wrong K) |
| Do / Don't | Usage examples with rationale |
| Changelog | Linked to package releases |

### 6.4 Testing in and around the gallery

| Test | Tooling (Svelte + Capacitor 9, recommended) | Fallback if RN + Expo is chosen | Runs |
|---|---|---|---|
| Unit/logic (formatters, thresholds, cost validation) | Vitest | Vitest/Jest | Every PR |
| Component interaction | Storybook play functions run via Vitest browser mode (Storybook test addon, Playwright provider) | Same on RNW stories; on native via Storybook RN + Maestro flows | Every PR |
| Accessibility automated | axe (Storybook a11y addon) on every story, failing on violations | axe on RNW; native: XCUI accessibility audits (`performAccessibilityAudit`) and Android Accessibility Test Framework checks on the native gallery | Every PR |
| Visual regression (web/webview) | Playwright screenshots of every story in Chromium, WebKit and Firefox at phone (390×844), tablet and desktop viewports × light/dark/sunlight × LTR/RTL (matrix stories keep counts manageable). Self-hosted baseline in repo via `toHaveScreenshot`, or Chromatic if budget allows | Same for RNW | Every PR |
| Visual regression (native) | The gallery inside the iOS/Android shells screenshotted on simulators/emulators via XCUITest / Maestro for a **smoke subset** (fonts, safe areas, Dynamic Type, bridge components) | Storybook RN on device: Maestro (or Detox) iterates stories and screenshots them; compared with odiff/pixelmatch | Nightly + release |
| Native surfaces | swift-snapshot-testing, Paparazzi/Roborazzi | same | Every PR touching native |
| Token checks | Contrast + CVD script over compiled tokens; Style Dictionary build | same | Every token PR |
| Lint gates | ESLint/stylelint rules: screens may import only from `@jetlag/ui`, no colour literals, no `px` outside tokens, no inline styles, no `look` prop, **no literal text** (`jetlag/no-literal-text`, §4.7), **no `Date`/epoch time props** (Temporal only); every exported component has a story file and a matrix story | same (RN StyleSheet lint) | Every PR |
| i18n checks | Pseudo-locale literal detector over every story; missing-key and unused-key check against the catalog; review-status report | same | Every PR |
| Manual a11y review | VoiceOver, TalkBack, keyboard, Switch Control checklist on the native gallery | same | Before `stable` |

Screenshots are deterministic: fonts bundled, animations disabled
(`motion=instant`), fixed fake clock, map tiles served from a local fixture
tile set (PMTiles) to avoid network variance.

### 6.5 Shared fixtures and mock data

Package `@jetlag/fixtures` (`packages/fixtures`; pure TS, no UI; catalogs
generated from `@jetlag/rules`), consumed by the gallery, unit
tests, E2E tests, the backend's tests and API docs examples:

| Fixture | Content |
|---|---|
| `cards` | Full base + expansion catalog **generated from the game model** (`01_game_model.md` card catalog), never hand-copied; per-card helpers for each size |
| `questions` | Full catalog per size (incl. tentacles absent in small), each question in every state (`questionStates.ts`) |
| `messages` | Fixture message sets generated from the real catalogs: `catalog` (source locale), `short`, `long`, `pseudo`, `rtl` (§4.7), plus typed helpers `msg('question.radar.title', {distance})`. Stories may only take text from here |
| `content` | Card/question texts from the game content files (V2-6), not copied |
| `players`, `teams` | Generated names in several scripts (Latin, Arabic, CJK, very long names), generated abstract avatars (no real faces) |
| `rooms`, `games`, `runs` | Lobby variants, mid-run, end game, multi-day with rest |
| `feed` | Conversations mixing text (with formatting, emoji, long German words, RTL text), media, pins, system events, rich cards, reactions |
| `curses` | Each curse in each active-curse state, with counters and timers |
| `hands` | Edge cases: empty, at limit, over limit, with Duplicate, expanded limit 8, Open Mind |
| `map` | A fictional city "Testhaven" (GeoJSON borders, stations, lines, POIs, admin divisions) designed to exercise every question geometry, plus a small real OSM extract (ODbL, attributed) for realism; PMTiles basemap for offline tests |
| `scenarios` | Scripted timelines (event log + Temporal clock + connectivity track) e.g. "question goes overdue then answered", "curse cast during pending question", "pause during move", "answer queued in a tunnel, delivered 40 s before / 20 s after the deadline", "offline 12 min then catch-up", "stale hider location forces asserted answer", "Trickster window" — driving the Playground and E2E tests |
| `mapRules`, `curation` | Category definitions, computed-answer proposals with provenance, review-queue items in every reason, provenance histories, offline pack states |
| `builders` | `makeQuestion({category: 'radar', state: 'pending', deadlineIn: 45})`, etc., all typed against the API schema (generated types from `05_tech_stack.md`'s API spec) so fixtures fail to compile when the schema changes |
| `clock` | `FakeClock` with `advance(Temporal.Duration)`, `pause()`, `setTimeZone()`, scrubbing for gallery controls; DST-transition presets for `ZonedTime` |

### 6.6 Gallery tooling (Svelte + Capacitor 9, per 05)

05 recommends **Svelte 5 + SvelteKit 3 + Capacitor 9** (05 §1.3, pending
product-owner confirmation). The gallery follows 05's repo layout (05 §12):

| Aspect | Tooling |
|---|---|
| Location | `apps/gallery/` (Storybook for Svelte), stories next to components in `packages/ui/` (`@jetlag/ui`); tokens from `packages/tokens/`, fixtures from `packages/fixtures/`, map stories from `packages/map/`, message fixtures from `messages/` |
| Component implementation | Svelte 5 components rendering DOM; one renderer on web and in the shells |
| Web gallery | Storybook (`@storybook/svelte-vite`), Svelte CSF; static build on `main` |
| On-device gallery | The static Storybook build bundled into a "Gallery" flavour of the Capacitor shells (`apps/ios`, `apps/android`), same webview config and real bridge (haptics, share, pickers, insets, Dynamic Type injection, `NavChrome` tab bar) |
| Navigation stories (§3.5) | Web rendering everywhere; the iOS native tab bar in the Gallery shell flavour, simulated (labelled) on the web |
| Map stories | MapLibre GL JS via `MapSurface` (`@jetlag/map`), identical on web and device |
| VR | Playwright screenshots of every story (Chromium/WebKit/Firefox); on-device smoke subset via XCUITest / Maestro in the shells |
| Interaction tests | Storybook play functions via Vitest browser mode |
| i18n literal lint | eslint-plugin-svelte + `svelte-check` custom rule (05 §12 "no raw text") |
| Native-only surfaces | SwiftUI/Compose previews + snapshots imported into the "Native" section |
| OTA | Live updates replace the web bundle; the gallery build tracks the same channel |

*Fallback if React Native + Expo is chosen instead:* Storybook for React
Native on device plus `@storybook/react-native-web-vite` on the web, the same
CSF stories, device VR as a first-class suite, and map overlays restricted to
the MapLibre style spec. Stack-independent P0 work (tokens, icons, fixtures,
message fixtures, specs) is unaffected.

### 6.7 Definition of done (per component)

A component reaches **`beta`** (usable in screens) when:

- [ ] Spec written (`*.spec.md`): purpose, anatomy, props, states, look
      mappings, a11y behaviour, motion, haptics.
- [ ] Implemented using tokens only (no literals); props typed; no business
      logic beyond presentation (state comes from props/stores).
- [ ] **No visible or a11y string literals**; all text via `Msg`/`MsgRef`
      props or `UiMessagesProvider` defaults; message keys listed in docs
      (§4.7).
- [ ] Time props are Temporal types; distance/unit display reads
      `GameContext` (no unit prop in game components).
- [ ] If it shows something the user sends: delivery states (queued,
      sending, delivered, failed, urgent) covered by stories.
- [ ] Stories: default, matrix (all variants × states), platform triptych,
      interactive args; time-based components have a clock scrubber.
- [ ] Works in light, dark, sunlight; hider/seeker/neutral roles.
- [ ] Works at 200% font scale without clipping; RTL; pseudo-locale; short and long message variants.
- [ ] axe clean; target sizes ≥ 48 (≥ 56 for primary game actions); keyboard
      operable on web; accessible name/role/state on every interactive part.
- [ ] Reduced-motion variant for every animation.
- [ ] Interaction tests for core behaviour; VR baselines committed.
- [ ] Uses shared fixtures (no inline mock data).

**`stable`** additionally requires:

- [ ] 310% font scale accessibility layout verified.
- [ ] Manual VoiceOver + TalkBack pass on the native gallery with the
      transcript recorded in the docs; screen-reader timer behaviour verified.
- [ ] Greyscale/CVD review passed (meaning survives without colour).
- [ ] On-device check on iOS and Android (Capacitor shell builds),
      including haptics, native features and both navigation hosts where
      relevant.
- [ ] Performance budget met: renders in < 8 ms on a mid-range Android device
      (Pixel 6a class) for list items/bubbles; no layout thrash on ticking
      timers (only digits update); card draw animation ≥ 55 fps.
- [ ] Design review sign-off and docs (do/don't) complete; brand surfaces checked against the physical game where TC items are closed (§2.1).
- [ ] Copy: all messages used by the component are `reviewed` in the catalog (V2-6).
- [ ] Privacy review for components showing role-sensitive data (map layers,
      RunClock, HandTray, notifications): verified they cannot render
      hider-private data in seeker contexts.

---

## 7. Build order

Gallery work starts in week 1, in parallel with backend foundations. Phases
overlap; each phase lists what it unblocks in screens (screen names per
`03_app_layout_and_flows.md`, assumed).

| Phase | Components | Unblocks screens |
|---|---|---|
| **P0 Foundations** (wk 1–2) | Token pipeline (DTCG → CSS/TS/Swift/Kotlin + MapLibre style fragments) with the **revision 2 palette** (§2.2), brand shapes (badge, hexagon, banner), fonts (Archivo + Roboto), icon pipeline + initial game icons (incl. provenance/sync glyphs), ThemeProvider/LookProvider, **GameContextProvider** (units, time zone), **UiMessagesProvider + `Msg` brands + literal-text lint**, Text, Icon, layout primitives, Surface, Pressable, Announcer/LiveRegion, **Temporal formatters**, ClockProvider/FakeClock (Temporal), **SyncProvider/useConnectivity**, haptics/sound services, gallery skeleton (Svelte Storybook, `apps/gallery`) with triptych decorator and toolbar toggles (message length, units, time zone, connectivity, nav host), fixtures + **message fixtures** skeleton, VR + a11y + i18n CI. **Design task:** close TC items O3/O7/O8 against the physical game (category and card colours, card anatomy, size pill). | Nothing yet, but all later work depends on this |
| **P1 Primitives + auth** (wk 2–5) | Button, IconButton, ButtonGroup, FAB, HoldToConfirm, TextField, TextArea, SearchField, CodeInput, Switch, Checkbox, RadioGroup, SegmentedControl, Slider, Stepper, Select, Avatar, Badge, Chip, Tag, Tooltip, Toast, Banner, Dialog, Sheet, Popover, Menu, Tabs, navigation contracts + **web host** (AppShell, TabBar/NavigationBar/Rail/Sidebar, TopBar, StackScreen, BackHandler), ListItem/List, Card, Divider, Skeleton, Spinner, ProgressBar/Ring, EmptyState, ErrorState, KeyValue, Accordion, PermissionPrimer, ChecklistItem, Breadcrumbs, **EmailOtpVerification, PasskeyPrompt, SocialSignInButton** | Sign-up/sign-in (email + passkey, social), email verification, profile, settings, permission onboarding |
| **P1b Native nav integration** (~wk 4–6, after spike S5) | iOS `NavChrome` tab-bar adapter for AppShell/TabBar, interactive edge-swipe-back for StackScreen, Android predictive-back wiring for BackHandler/StackScreen, native alerts/menus/pickers via the bridge (§3.5), on-device nav stories | Native-feeling navigation on iOS/Android |
| **P2 Game atoms, time, lobby, sync** (wk 4–7) | SizePill, SizeValue, DynamicUnit (GameContext units), RulesSnippet, QuestionCategoryIcon (hexagon), card-type icons, Countdown (Temporal), TimerChip, **ZonedTime**, RunClock (incl. `notStarted`), TeamBadge, RoleBanner, PlayerAvatarStack, PlayerRow, LobbyTeamBoard, RoomSettingsSummary, InviteQR, ShareLink, UnlockChallenge, UnlockBadge, FlowStepper, FullScreenTakeover (POV-cut motion), ReturnToGameBar, LocationSharingPill, CoachMark, QrScanner, HidingOrderList, RoomCard, **ConnectionStatusBanner (extended), SyncStatusIndicator, DeliveryStatus, OutboxSheet**, DateTimePicker (Temporal), DurationInput; **MapView spike** (basemap theming, one diagram-style overlay, casing; MapLibre GL JS via `MapSurface`) | Unlock flow, room creation (non-map parts), invites, lobby, rules reference, offline and sync states everywhere |
| **P3 Feed + uploads** (wk 6–9) | FeedList, MessageBubble (delivery states), MediaMessage, VoiceMessage, VoiceRecorder, **ResumableUploadProgress**, LocationPinMessage, SystemEventMessage (incl. `reconciled`, `catchUp`), RichCardMessage shell, ReactionBar/Picker, Composer (offline), AttachmentTray, FormattingToolbar, TypingIndicator, MediaViewer, MediaPicker, MiniMap, MapCard | In-game feed/chat for both roles, including offline |
| **P4 Questions + computed answers + map rules** (wk 8–11) | QuestionCategoryTile, QuestionCatalog (book variant), QuestionComposer ("This question uses"), QuestionCard (all states incl. queued/answerQueued, tilted banners), AnswerControls (`mode`), **ComputedAnswerPanel, AnswerExplanationVisual, AnswerProvenance, StaleLocationFlag**, AnswerSummary, QuestionHistory, PhotoCapture, **CategoryFeatureList, MapRulesView, CategoryDefinitionCard** (incl. `row`), ThermometerTracker, **TripPatternPicker**, ActiveStrip (question slot) | Ask question, review/send computed answer, history, in-game Map rules |
| **P5 Cards, curses, timers** (wk 10–14) | HiderCard (provisional faces → TC O7 faces), DrawKeepPicker, HandTray, DiscardPile, DeckCounter, CardDetailSheet, CurseCard (computed conditions, castQueued), CurseCastFlow, PowerupPlayFlow, TimeTrapMarkerCard, CardSelectGrid, CooldownList, EvidenceCapture, ActivityTimer, DiceRoller, CoinFlip, **TricksterOverride**, ActiveStrip (curse slots), PauseOverlay (V2-13 confirmations), RestPeriodScreen, GameDayTimer, NotificationPreview, Live Activity / Live Update templates | Hider hand, card draw after answers, casting curses, seekers' curse tracking, pause, multi-day |
| **P6 Map, offline packs, curation** (wk 9–16, parallel track with the maps team) | MapView (full, offline pack source), PlayerMarker (stale), StationMarker (hexagon), ZoneCircle, QuestionGeometryOverlay (diagram style), EliminationMask, CandidateArea, POIMarker, AdminDivisionLayer, TransitLineLayer, MapLegend, LayerToggle, MapControls, MeasureTool, MapSummary, MapAttribution, PlayerTrail, PinMarker, BorderLayer, CurseAidOverlay, StationDetailSheet, PoiDetailSheet, RemainingStationsCounter, ConstraintList, StationPicker, AnnotationToolbar, AnnotationLayer, **OfflinePackManager, OfflinePackProgress, StorageUsageMeter**; authoring: BorderEditor tools, StationCurator, **CurationQueueItem, FeatureProvenance, BulkActionBar, CategoryDefinitionEditor**, MapEditorShell, FileDropzone, TransitSourcePicker, AdminLevelMapper, SizeFitIndicator, ValidationList, MapVersionDiff, **QuestionAvailabilityList, PublishDialog, SandboxControls** | Game map (both roles), offline map packs (v1), player-map authoring and curation |
| **P7 Scoring & polish** (wk 14–17) | ScoreBoard, RunSummary/ScoreBreakdown (count-up), RunTimeline, ShareResultImage, HangmanBoard (optional), title-card celebration motions tuned against TC O9 | End of run, end of game, results |

Because offline map packs are v1 (V2-5), `OfflinePackProgress` gets an early
version in P2 for lobby readiness; the full manager lands in P6. Curation
components start in P6 week 9, since map authoring is the first map consumer
and the authoritative map depends on curation quality (V2-1).

The map track starts early (spike in P2) because it is the longest-lead and
riskiest component group; player-map authoring (pre-game, web-first) is the
first map consumer.

### 7.0 Views and controllers (V2-17)

Screens are built as a view plus a controller. The view (in `@jetlag/ui` for
shared components, or the app's view layer for screens) takes a view-model
and callbacks as props. The controller builds the view-model from client
state and handles the callbacks. Gallery stories render views only, with
fixture view-models, so every screen and every state can be previewed
without a backend. View modules may not import `@jetlag/client`,
`@jetlag/bridge` or `@jetlag/api` (lint rule added with the first screen
task).

### 7.1 How the gallery gates screen implementation

1. **Status gate.** Each component's status lives in its story metadata
   (`parameters.status`). A CI check parses imports in `apps/*/screens/**`:
   using a `draft` component fails the build; release branches fail on any
   `beta`.
2. **No ad-hoc UI.** Lint forbids raw colours, sizes, inline styles, direct
   use of platform primitives and the `look` prop in screen code. If a screen
   needs something missing, the path is a component request (issue template)
   → spec → gallery → screen.
3. **Screen stories.** Every screen has a story under `Screens/` composed from
   components with fixtures, reviewed in the triptych before wiring real
   data. Screen VR baselines catch composition regressions.
4. **Thin-slice exception.** To avoid blocking, a screen may use a `beta`
   component whose `stable` checklist is incomplete — tracked automatically
   (a dashboard of "beta in use") and must be cleared before release.
5. **Versioning.** `@jetlag/ui` (with `@jetlag/tokens`) is versioned with changesets; breaking
   prop changes require a codemod or migration note. Screens pin to the
   workspace version (monorepo), so a breaking change updates all screens in
   the same PR.

---

## Open questions

Resolved in revision 2 and removed: licensing of official IP and gallery
visibility (V2-12), category colours vs official colours (now: match the
physical game, §2.2.4), native containers for option A (now §3.5, final per
05).

1. **Close the TC items (§2.1.1).** A designer with the physical base game and
   expansion must sample and document: category colours and icons in the
   investigation book (O8), card faces per type including typeface, layout,
   S/M/L printing and card back (O7), the size-pill artwork (O3), and the
   show's on-screen graphics for cards, timers and maps (O9). Who does this,
   and can the product owner supply scans of the cards and book for the
   `illustration` slots?
2. **If the book's real category colours fail CVD distinctness**, do we keep
   them exactly (current plan: yes, relying on glyph + name), or allow a
   slight shift?
3. **Brand name and display font.** "Waypoint" and Archivo are placeholders.
   With licensing ignored, should the app present itself with the official
   *Jet Lag: The Game* wordmark, or keep its own name with the official look?
4. **Hold-to-confirm default.** Hold vs two-step as the default confirm style
   needs user testing outdoors (gloves, motion).
5. **Sunlight auto-switching.** Native apps could use the ambient light sensor
   (Android); iOS exposes no public API. Is a manual toggle plus the OS
   contrast setting enough?
6. **Sound default.** Off in-app by default is a guess; validate with players.
7. **Live Activities/Live Updates scope.** Which timers deserve lock-screen
   presence per role, and the push budget for updates. Should a "not
   delivered" answer show on the lock screen?
8. **Commercial VR service** (Chromatic) vs self-hosted
   Playwright baselines. This becomes more pressing if 05 picks RN (device VR
   is first-class there).
9. **Hider screen privacy in public.** Offer a quick "privacy blur" for the
   hider UI during the end game? Low cost; needs a product decision.
10. **Feed formatting scope.** Markdown-lite shortcuts vs a toolbar. "Basic
    formatting" in the brief is unspecified.
11. ~~**Local answer preview offline**~~ *(resolved by 01 §4.7 / 02 §4.2)*:
    the hider client computes the preview locally on its offline map pack with
    the shared `@jetlag/geo` engine; the server recomputes on receipt.
12. ~~**Stale-location threshold**~~ *(resolved)*: `FIX_MAX_AGE = PT60S`,
    `FIX_MAX_ACCURACY = 50 m` (02 §4.2.1).
13. ~~**Trickster window display**~~ *(resolved, 01 §4.8)*: every seeker
    answer in the window shows "Trickster active — may be false"; the override
    is revealed at run end.

## Dependencies on other sections

- **`00_brief.md` §4** — V2-1…V2-15 are binding. This section implements
  V2-1 (computed-answer, map-rules and curation components), V2-2 (units from
  game context), V2-4 (Temporal props), V2-5 (sync/outbox/offline pack
  components), V2-6 (no literals, catalog messages, gallery message
  fixtures), V2-7 (auth components, no PhoneInput in v1), V2-11/12 (visual
  direction), V2-13 (pause/game-day confirmation UI) and V2-14 (navigation
  host contracts).
- **`01_game_model.md`** — card and question catalogs (from content files,
  V2-6), question/curse/run state machines, timer semantics on three clocks,
  hider clock start (V2-3), Trickster semantics, which curse conditions are
  map-computable. QuestionCard, HiderCard, CurseCard, CurseCastFlow,
  DrawKeepPicker, Countdown and ComputedAnswerPanel states must match these.
  Assumed state names: question `queued | pending | answered | vetoed |
  randomized | overdue | cannotAnswer | null | notWithinReach`; curse
  `castQueued | active | blocking | awaitingVerification | cleared | expired |
  cancelled`.
- **`02_maps.md`** — the single map renderer and style spec (§2.2.7 diagram
  tokens must be expressible in the MapLibre style spec), answer computation
  and its explanation geometry (role-filtered), category definitions and the
  curation model (review-queue reasons, provenance records, bulk operations),
  offline pack format/size/resume behaviour, stale-location thresholds, POI
  categories (icon set must cover them).
- **`03_app_layout_and_flows.md`** — screen list, navigation per platform,
  where ActiveStrip/RoleBanner/SyncStatusIndicator live, offline and catch-up
  flows, Map rules screen, auth flow (email OTP, passkey, social), and the
  revision 2 component requests now in §5.10 (DeliveryStatus, ZonedTime,
  MapRuleEntry → CategoryDefinitionCard `row`, AnswerControls `mode`,
  QuestionComposer "This question uses", RunClock `notStarted`,
  SystemEventMessage `catchUp`, PhoneInput dropped).
- **`05_tech_stack.md`** — **framework choice (V2-15): RN + Expo vs Svelte +
  Capacitor 9**, which decides the component implementation, the gallery stack
  (§6.6), the native vs web navigation host (§3.5, V2-14) and the map
  renderer binding. Also: native bridge/modules (haptics, share, pickers,
  permissions, Dynamic Type, safe areas, native nav), the i18n library and
  catalog format (Unicode MessageFormat 2, review status, per-platform export for native
  surfaces), the Temporal polyfill, the client outbox/idempotency and sync
  store behind `SyncProvider`, resumable upload protocol, OTA/live-update
  channels for the gallery build, the monorepo layout (`@jetlag/ui`,
  `@jetlag/tokens`, `@jetlag/fixtures`, `@jetlag/i18n`, `apps/gallery`), API
  schema/type generation used by fixtures, server error codes + params
  (rendered from catalogs), CI for VR (browsers, simulators), push and Live
  Activity infrastructure, and EXIF stripping.
