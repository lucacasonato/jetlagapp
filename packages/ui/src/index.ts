// @jetlag/ui: the Waypoint components (04 §5). Views only: they render from
// props and report actions through callbacks (V2-17).

// Providers and their contexts
export { default as ThemeProvider } from "./providers/ThemeProvider.svelte";
export { default as LookProvider } from "./providers/LookProvider.svelte";
export { default as GameContextProvider } from "./providers/GameContextProvider.svelte";
export { default as UiMessagesProvider } from "./providers/UiMessagesProvider.svelte";
export {
  type Density,
  DENSITY_NAMES,
  type Direction,
  getOptionalThemeContext,
  getThemeContext,
  type Look,
  LOOK_NAMES,
  MOTION_NAMES,
  type MotionPreference,
  type Role,
  ROLE_NAMES,
  THEME_NAMES,
  type ThemeContext,
  type ThemeName,
} from "./context/theme.ts";
export {
  type GameContext,
  getGameContext,
  requireGameContext,
  type ViewerRole,
} from "./context/game.ts";
export {
  getMessagesContext,
  getOptionalMessagesContext,
  type MessageCatalog,
  type MessagesContext,
  UI_MESSAGE_KEYS,
  type UiMessageName,
  type UiMessages,
} from "./context/messages.ts";

// Text types
export {
  isMsgRef,
  isUserText,
  type Msg,
  type MsgParam,
  type MsgParts,
  type MsgRef,
  type TextContent,
  type UserText,
  userText,
} from "./msg.ts";

// Foundations
export { default as Text } from "./foundations/Text.svelte";
export { default as Heading } from "./foundations/Heading.svelte";
export { default as Icon } from "./foundations/Icon.svelte";
export { default as Box } from "./foundations/Box.svelte";
export { default as Stack } from "./foundations/Stack.svelte";
export { default as Inline } from "./foundations/Inline.svelte";
export { default as Grid } from "./foundations/Grid.svelte";
export { default as Spacer } from "./foundations/Spacer.svelte";
export { default as SafeArea } from "./foundations/SafeArea.svelte";
export { default as Surface } from "./foundations/Surface.svelte";
export { default as Pressable } from "./foundations/Pressable.svelte";
export { default as StateLayer } from "./foundations/StateLayer.svelte";
export { default as SplitRow } from "./foundations/SplitRow.svelte";
export {
  createStateLayer,
  type RippleHandle,
  type StateLayerController,
  type StateLayerHooks,
  type StateLayerLook,
  type StateLayerOptions,
  type StateLayerView,
} from "./foundations/state-layer.ts";
export {
  readSpring,
  sampleSpring,
  type Spring,
  type SpringParams,
  springPosition,
} from "./foundations/spring.ts";
export { type Space, SPACES } from "./foundations/space.ts";
export type {
  Align,
  Justify,
  LayoutElement,
  LayoutProps,
} from "./foundations/layout.ts";
export {
  HEADING_LEVELS,
  HEADING_ROLES,
  type HeadingLevel,
  TEXT_ROLES,
  TEXT_TONES,
  type TextRole,
  type TextTone,
} from "./foundations/text-roles.ts";

// Assistive technology helpers
export { default as VisuallyHidden } from "./a11y/VisuallyHidden.svelte";
export { default as LiveRegion } from "./a11y/LiveRegion.svelte";
export { default as Announcer } from "./a11y/Announcer.svelte";
export { focusWithoutRing } from "./a11y/focus-modality.ts";
export {
  type AnnounceOptions,
  type Announcer as AnnouncerService,
  createAnnouncer,
  getAnnouncer,
  type Politeness,
} from "./a11y/announcer.ts";

// Formatters
export {
  type DateStyle,
  type DurationStyle,
  type DurationUnit,
  formatBytes,
  formatCount,
  formatDay,
  formatDistance,
  formatDuration,
  formatInstant,
  formatRelativeTime,
  type FormatStyle,
  formatZoned,
  viewerTimeZone,
} from "./format/formatters.ts";
export { type Formatters, getFormatters } from "./format/context.ts";

// Display, feedback, containers and overlays (DS-04b)
export { default as Avatar } from "./display/Avatar.svelte";
export { default as Badge } from "./display/Badge.svelte";
export { default as Chip } from "./display/Chip.svelte";
export { default as Tag } from "./display/Tag.svelte";
export { default as Spinner } from "./display/Spinner.svelte";
export { default as Skeleton } from "./display/Skeleton.svelte";
export { default as ProgressBar } from "./display/ProgressBar.svelte";
export { default as ProgressRing } from "./display/ProgressRing.svelte";
export { default as KeyValue } from "./display/KeyValue.svelte";
export { default as Banner } from "./feedback/Banner.svelte";
export { default as Toast } from "./feedback/Toast.svelte";
export { default as ToastHost } from "./feedback/ToastHost.svelte";
export { default as EmptyState } from "./feedback/EmptyState.svelte";
export { default as ErrorState } from "./feedback/ErrorState.svelte";
export {
  createToasts,
  getToasts,
  type ToastInput,
  type ToastItem,
  type Toasts,
} from "./feedback/toasts.ts";
export { FEEDBACK_TONES, type FeedbackTone } from "./feedback/tone.ts";
export { default as Card } from "./containers/Card.svelte";
export { default as List } from "./containers/List.svelte";
export { default as ListSection } from "./containers/ListSection.svelte";
export { default as ListItem } from "./containers/ListItem.svelte";
export { default as Divider } from "./containers/Divider.svelte";
export { default as Disclosure } from "./containers/Disclosure.svelte";
export { default as Accordion } from "./containers/Accordion.svelte";
export { default as Tabs } from "./containers/Tabs.svelte";
export { default as Breadcrumbs } from "./containers/Breadcrumbs.svelte";
export { default as Dialog } from "./overlays/Dialog.svelte";
export type { DialogAction } from "./overlays/dialog.ts";
export { default as Sheet } from "./overlays/Sheet.svelte";
export { default as Popover } from "./overlays/Popover.svelte";
export { default as Menu } from "./overlays/Menu.svelte";
export type { MenuEntry, MenuItem } from "./overlays/menu.ts";
export { default as Tooltip } from "./overlays/Tooltip.svelte";
export {
  type Detent,
  DETENTS,
  SHEET_SIZES,
  type SheetSize,
} from "./overlays/detents.ts";
export { dismissTopLayer } from "./overlays/layers.ts";
export {
  type AlertSpec,
  type MenuSpec,
  type NativeAlertModel,
  type NativeAlertPort,
  type NativeMenuModel,
  type NativeMenuPort,
  presentNativeAlert,
  presentNativeMenu,
  toNativeAlert,
  toNativeMenu,
} from "./overlays/native-ui.ts";
export type { ActionSpec } from "./internal/actions.ts";

// Gallery status
export {
  COMPONENT_STATUSES,
  type ComponentStatus,
  isComponentStatus,
} from "./status.ts";

// Demo views from the gallery setup (DS-02)
export { default as DemoPill } from "./DemoPill.svelte";
export { default as DemoScreen } from "./screens/DemoScreen.svelte";

// Actions (04 §5.2)
export { default as Button } from "./actions/Button.svelte";
export { default as IconButton } from "./actions/IconButton.svelte";
export { default as ButtonGroup } from "./actions/ButtonGroup.svelte";
export { default as FAB } from "./actions/FAB.svelte";
export { default as HoldToConfirm } from "./actions/HoldToConfirm.svelte";
export { default as MediaPicker } from "./actions/MediaPicker.svelte";
export {
  BUTTON_SIZES,
  BUTTON_VARIANTS,
  type ButtonSize,
  type ButtonVariant,
  CONFIRM_MODES,
  type ConfirmMode,
} from "./actions/button.ts";

// Inputs (04 §5.2)
export { default as TextField } from "./inputs/TextField.svelte";
export { default as TextArea } from "./inputs/TextArea.svelte";
export { default as SearchField } from "./inputs/SearchField.svelte";
export { default as CodeInput } from "./inputs/CodeInput.svelte";
export { default as Switch } from "./inputs/Switch.svelte";
export { default as Checkbox } from "./inputs/Checkbox.svelte";
export { default as RadioGroup } from "./inputs/RadioGroup.svelte";
export { default as SegmentedControl } from "./inputs/SegmentedControl.svelte";
export { default as Slider } from "./inputs/Slider.svelte";
export { default as Stepper } from "./inputs/Stepper.svelte";
export { default as Select } from "./inputs/Select.svelte";
export { default as DateTimePicker } from "./inputs/DateTimePicker.svelte";
export { default as DurationInput } from "./inputs/DurationInput.svelte";
export { default as ChecklistItem } from "./inputs/ChecklistItem.svelte";
export type { ListboxOption } from "./inputs/combobox.ts";
export type { CodeCharset } from "./inputs/code.ts";
export type { DurationField } from "./inputs/duration.ts";
export type { ChecklistStatus, ChoiceOption } from "./inputs/types.ts";
export { useLook } from "./context/look.ts";

// Flow, reference, media and session components (DS-04c)
export { default as FlowStepper } from "./flow/FlowStepper.svelte";
export { default as FullScreenTakeover } from "./flow/FullScreenTakeover.svelte";
export { default as CoachMark } from "./flow/CoachMark.svelte";
export {
  type FlowMarkerState,
  type FlowStep,
  type FlowStepStatus,
  TAKEOVER_KINDS,
  type TakeoverKind,
} from "./flow/flow.ts";
export { default as RulesSnippet } from "./reference/RulesSnippet.svelte";
export type { RulesBlock, RulesCell } from "./reference/rules.ts";
export { default as MediaViewer } from "./media/MediaViewer.svelte";
export type { MediaItem, MediaKind } from "./media/media.ts";
export { thumbRect } from "./media/origin.ts";
export type { Rect as MediaRect } from "./media/dismiss.ts";
export { default as PhotoRedactor } from "./media/PhotoRedactor.svelte";
export {
  cellSize,
  type RedactMark,
  type RedactPoint,
  type RedactTool,
} from "./media/redact.ts";
export { default as QrScanner } from "./media/QrScanner.svelte";
export {
  createNativeQrSource,
  createWebQrSource,
  QrError,
  type QrFailure,
  type QrScanOptions,
  type QrSource,
} from "./media/qr.ts";
export { default as ReturnToGameBar } from "./session/ReturnToGameBar.svelte";
export { default as LocationSharingPill } from "./session/LocationSharingPill.svelte";
export {
  RETURN_STATES,
  type ReturnState,
  SHARING_STATES,
  type SharingState,
} from "./session/session.ts";
// Game atoms, time, lobby, onboarding and sync (DS-06)
export {
  type HapticImpact,
  type HapticNotice,
  type HapticPattern,
  type Haptics,
  type HapticStep,
  playPattern,
  setHapticsContext,
  silentHaptics,
  useHaptics,
} from "./context/haptics.ts";
export { default as ClockProvider } from "./providers/ClockProvider.svelte";
export {
  type ClockContext,
  getClockContext,
  requireClockContext,
} from "./context/clock.ts";
export { default as Countdown } from "./time/Countdown.svelte";
export { default as TimerChip } from "./time/TimerChip.svelte";
export { default as RunClock } from "./time/RunClock.svelte";
export { default as ZonedTime } from "./time/ZonedTime.svelte";
export {
  CLOCK_BASES,
  type ClockBasis,
  COUNTDOWN_KINDS,
  COUNTDOWN_STATES,
  type CountdownKind,
  type CountdownState,
  countdownView,
  DEFAULT_BASIS,
  defaultThresholds,
  formatCountdown,
  PAUSE_REASONS,
  type PauseReason,
  type Thresholds,
} from "./time/countdown.ts";
export {
  RUN_CLOCK_STATES,
  RUN_CLOCK_VARIANTS,
  type RunBonuses,
  type RunClockState,
  type RunClockVariant,
} from "./time/runclock.ts";
export { ZONED_STYLES, type ZonedStyle } from "./time/zoned.ts";
export { default as SizePill } from "./game/SizePill.svelte";
export { default as SizeValue } from "./game/SizeValue.svelte";
export { default as DynamicUnit } from "./game/DynamicUnit.svelte";
export { default as TeamBadge } from "./game/TeamBadge.svelte";
export { default as TeamRoster } from "./game/TeamRoster.svelte";
export { default as PlayerAvatarStack } from "./game/PlayerAvatarStack.svelte";
export { default as PlayerRow } from "./game/PlayerRow.svelte";
export { default as RoleBanner } from "./game/RoleBanner.svelte";
export {
  type LocationSharing,
  type PlayerView,
  type RosterLocation,
  type RosterPlayer,
  type RosterTeam,
  type RosterView,
  SIZE_NAMES,
  type SizeName,
  TEAM_SLOTS,
  type TeamRole,
  type TeamSlot,
  type TeamView,
} from "./game/game.ts";
export { default as LobbyTeamBoard } from "./lobby/LobbyTeamBoard.svelte";
export { default as InviteQR } from "./lobby/InviteQR.svelte";
export { default as ShareLink } from "./lobby/ShareLink.svelte";
export { default as UnlockChallenge } from "./lobby/UnlockChallenge.svelte";
export { default as UnlockBadge } from "./lobby/UnlockBadge.svelte";
export type { BoardTeam, Destination } from "./lobby/board.ts";
export { default as RoomSettingsSummary } from "./lobby/RoomSettingsSummary.svelte";
export { default as HidingOrderList } from "./lobby/HidingOrderList.svelte";
export { default as RoomCard } from "./lobby/RoomCard.svelte";
export {
  type GameDayView,
  type HidingRunView,
  type PinnedMapView,
  type RoomCardBadges,
  type RoomCardRole,
  type RoomCardRunClock,
  type RoomCardVariant,
  type RoomCardView,
  type RoomCardWinner,
  type RoomSettingsView,
  type RunStatus,
  runStatus,
  type UnitsName,
} from "./lobby/room.ts";
export { default as PermissionPrimer } from "./onboarding/PermissionPrimer.svelte";
export { default as EmailOtpVerification } from "./onboarding/EmailOtpVerification.svelte";
export { default as PasskeyPrompt } from "./onboarding/PasskeyPrompt.svelte";
export { default as SocialSignInButton } from "./onboarding/SocialSignInButton.svelte";
export { default as SocialSignInList } from "./onboarding/SocialSignInList.svelte";
export {
  type AppleVariant,
  type GoogleVariant,
  type SocialProvider,
  socialProviderOrder,
  type SocialVariant,
  type SocialWording,
} from "./onboarding/social.ts";
export {
  PRIMER_KINDS,
  PRIMER_PLATFORMS,
  PRIMER_STATES,
  type PrimerKind,
  type PrimerPlatform,
  type PrimerState,
} from "./onboarding/primer.ts";
export { default as ConnectionStatusBanner } from "./sync/ConnectionStatusBanner.svelte";
export { default as SyncStatusIndicator } from "./sync/SyncStatusIndicator.svelte";

// Navigation host components (DS-05)
export { default as AppShell } from "./nav/AppShell.svelte";
export { default as TabBar } from "./nav/TabBar.svelte";
export { default as NavigationBar } from "./nav/NavigationBar.svelte";
export { default as NavigationRail } from "./nav/NavigationRail.svelte";
export { default as Sidebar } from "./nav/Sidebar.svelte";
export { default as TopBar } from "./nav/TopBar.svelte";
export { default as StackHost } from "./nav/StackHost.svelte";
export { default as StackScreen } from "./nav/StackScreen.svelte";
export { default as BackHandler } from "./nav/BackHandler.svelte";
export {
  captureGhost,
  currentGhost,
  type Ghost,
  GhostTrail,
  setGhostSource,
} from "./nav/ghosts.ts";
export { nativeStack, setNativeStack } from "./nav/native-stack.ts";
export {
  FullScreenOverlays,
  getFullScreenOverlays,
  setFullScreenOverlays,
} from "./nav/full-screen.ts";
export {
  backCancel,
  backCommit,
  type BackEdge,
  type BackHandlerFn,
  backProgress,
  type BackResult,
  handleBack,
  type PredictiveTarget,
  registerBackHandler,
  registerPredictiveTarget,
  subscribeBackWanted,
} from "./nav/back.ts";
export { type NativeTabModel, toNativeTabs } from "./nav/native-tabs.ts";
export { watchKeyboardInset } from "./nav/keyboard.ts";
export {
  connectNativeBack,
  connectNativeTabs,
  hasNativeTabs,
  type NativeBackPort,
  type NativeTabsController,
  type NativeTabsHandlers,
  type NativeTabsPort,
} from "./nav/native-chrome.ts";
export {
  type BackBehaviour,
  type BackConfirm,
  type BarAction,
  NAV_CHROMES,
  type NavBadge,
  type NavChrome,
  type NavItem,
  STACK_PRESENTATIONS,
  type StackPresentation,
  WINDOW_CLASSES,
  type WindowClass,
  windowClassFor,
} from "./nav/types.ts";
// Questions and computed answers (DS-08)
export { default as QuestionCategoryIcon } from "./questions/QuestionCategoryIcon.svelte";
export { default as QuestionCategoryTile } from "./questions/QuestionCategoryTile.svelte";
export { default as QuestionCatalog } from "./questions/QuestionCatalog.svelte";
export { default as QuestionComposer } from "./questions/QuestionComposer.svelte";
export { default as QuestionCard } from "./questions/QuestionCard.svelte";
export { default as QuestionHistory } from "./questions/QuestionHistory.svelte";
export { default as AnswerControls } from "./questions/AnswerControls.svelte";
export { default as ComputedAnswerPanel } from "./questions/ComputedAnswerPanel.svelte";
export { default as AnswerProvenance } from "./questions/AnswerProvenance.svelte";
export { default as AnswerSummary } from "./questions/AnswerSummary.svelte";
export { default as StaleLocationFlag } from "./questions/StaleLocationFlag.svelte";
export { default as TricksterOverride } from "./questions/TricksterOverride.svelte";
export { default as ActiveStrip } from "./questions/ActiveStrip.svelte";
export { default as MapRulesView } from "./questions/MapRulesView.svelte";
export { default as CategoryDefinitionCard } from "./questions/CategoryDefinitionCard.svelte";
export { default as CategoryFeatureList } from "./questions/CategoryFeatureList.svelte";
export {
  type ActiveItem,
  type ActiveTimer,
  type AnswerKind,
  type AnswerPhoto,
  type AnswerView,
  type AssertedReason,
  type AuditMark,
  type CardCost,
  type CatalogCategory,
  type CategoryDefinitionView,
  type ComputedProposal,
  type DeadlineView,
  type FeatureView,
  type FixView,
  type HiderPrivate,
  type HiderQuestion,
  type LocationState,
  type PinView,
  type PublicProvenanceView,
  QUESTION_CATEGORIES,
  QUESTION_STATES,
  type QuestionPublic,
  type QuestionRef,
  type QuestionState,
  type QuestionView,
  type SeekerQuestion,
  type SendFlags,
} from "./questions/questions.ts";
// Feed components (DS-07)
export { default as FeedList } from "./feed/FeedList.svelte";
export { default as MessageBubble } from "./feed/MessageBubble.svelte";
export { default as RichText } from "./feed/RichText.svelte";
export { default as MediaMessage } from "./feed/MediaMessage.svelte";
export { default as VoiceMessage } from "./feed/VoiceMessage.svelte";
export { default as VoiceRecorder } from "./feed/VoiceRecorder.svelte";
export { default as LocationPinMessage } from "./feed/LocationPinMessage.svelte";
export { default as SystemEventMessage } from "./feed/SystemEventMessage.svelte";
export { default as RichCardMessage } from "./feed/RichCardMessage.svelte";
export { default as ReactionBar } from "./feed/ReactionBar.svelte";
export { default as ReactionPill } from "./feed/ReactionPill.svelte";
export { default as EmojiPicker } from "./feed/EmojiPicker.svelte";
export { default as MessageFocus } from "./feed/MessageFocus.svelte";
export { default as ReactionPopup } from "./feed/ReactionPopup.svelte";
export { default as Composer } from "./feed/Composer.svelte";
export { default as AttachmentTray } from "./feed/AttachmentTray.svelte";
export { default as UploadProgress } from "./feed/UploadProgress.svelte";
export { default as DeliveryStatus } from "./feed/DeliveryStatus.svelte";
export { default as OutboxSheet } from "./feed/OutboxSheet.svelte";
export { default as OutboxList } from "./feed/OutboxList.svelte";
export type {
  AttachmentItem,
  CatchUpCount,
  ComposerVoice,
  DeliveryInfo,
  DeliveryState,
  FeedActions,
  FeedAuthor,
  FeedItem,
  FeedPosition,
  MediaThumb,
  MessageItem,
  Reaction,
  ReplyPreview,
  RichBlock,
  RichCardItem,
  RichCardKind,
  RichInline,
  SoftBlock,
  SystemEventKind,
  SystemItem,
  UnreadItem,
  UploadInfo,
  UploadState,
  VoicePlayback,
} from "./feed/feed.ts";
export {
  DELIVERY_STATES,
  RICH_CARD_KINDS,
  SYSTEM_EVENT_KINDS,
  UPLOAD_STATES,
} from "./feed/feed.ts";
export type { MessageFrameProps } from "./feed/frame.ts";
export { type DeliveryView, deliveryView } from "./feed/delivery.ts";
export {
  orderOutbox,
  outboxState,
  PENDING_KINDS,
  type PendingIntent,
  type PendingKind,
} from "./feed/outbox.ts";
export {
  type DiscardReason as VoiceDiscardReason,
  type MicPermission,
  MIN_DURATION as VOICE_MIN_DURATION,
  type RecordedVoice,
  type RecorderListener,
  type RecorderSource,
} from "./feed/recorder.ts";
export { VOICE_HAPTICS, type VoiceHaptic } from "./feed/voice-haptics.ts";
export { isSingleEmoji, QUICK_REACTIONS } from "./feed/emoji.ts";
export {
  EMOJI_CATEGORIES,
  type EmojiCatalog,
  type EmojiCategory,
  type EmojiEntry,
  loadEmojiCatalog,
  searchEmoji,
  type SkinTone,
} from "./feed/emoji-data.ts";
export {
  DEFAULT_REACTION_COUNT,
  frequentlyUsed,
  type PrefsStorage,
  type ReactionPrefs,
  ReactionPrefsStore,
  setReactionPrefsContext,
  useReactionPrefs,
} from "./feed/reaction-prefs.ts";
export { blocksText, plainBlocks, safeHref } from "./feed/rich.ts";
// Cards, curses, dice and pauses (DS-09)
export { default as HiderCard } from "./cards/HiderCard.svelte";
export { default as DrawKeepPicker } from "./cards/DrawKeepPicker.svelte";
export { default as HandTray } from "./cards/HandTray.svelte";
export { default as DeckCounter } from "./cards/DeckCounter.svelte";
export { default as DiscardPile } from "./cards/DiscardPile.svelte";
export { default as CardSelectGrid } from "./cards/CardSelectGrid.svelte";
export { default as CardCarousel } from "./cards/CardCarousel.svelte";
export { default as FlipCard } from "./cards/FlipCard.svelte";
export {
  bonusIn,
  bonusTotal,
  type CardAction,
  type CardDensity,
  type CardGlyph,
  type CardPlayability,
  type CardState,
  type CardView,
  type ConstraintStatus,
  constraintStatus,
  type DiscardConstraint,
  glyphOfDef,
  type HandLimit,
  overflowOf,
  PLAYABLE,
} from "./cards/cards.ts";
export { default as CurseCard } from "./curses/CurseCard.svelte";
export { default as CurseCastFlow } from "./curses/CurseCastFlow.svelte";
export { default as PowerupPlayFlow } from "./curses/PowerupPlayFlow.svelte";
export { default as PickList } from "./curses/PickList.svelte";
export { default as CardOrder } from "./curses/CardOrder.svelte";
export { default as TimeTrapList } from "./curses/TimeTrapList.svelte";
export {
  filterPicks,
  groupPicks,
  type PickGroup,
  type PickOption,
} from "./curses/pick.ts";
export type { TimeTrapView, TrapStatus } from "./curses/traps.ts";
export { default as EvidenceCapture } from "./curses/EvidenceCapture.svelte";
export {
  type CastCost,
  type CastOption,
  type CostVerdict,
  costVerdict,
} from "./curses/cast.ts";
export {
  type CostRecord,
  CURSE_STATES,
  CURSE_VARIANTS,
  type CurseCondition,
  type CurseCounter,
  type CursePenalty,
  type CurseState,
  type CurseTimer,
  type CurseVariant,
  type EvidenceView,
  isEnded,
} from "./curses/curses.ts";
export {
  categoryKey,
  type ClaimView,
  type ConstraintHandle,
  type EvidenceKind,
  type EvidenceRef,
  type GateHandle,
  type Handle,
  type HandlingAction,
  type HandlingStatus,
  type HangmanHandle,
  needsMedia,
  type SpottyHandle,
  type WatchHandle,
} from "./curses/handling.ts";
export { default as CurseHandling } from "./curses/CurseHandling.svelte";
export { default as CurseReview } from "./curses/CurseReview.svelte";
export {
  type EvidenceItem,
  type EvidenceSource,
  type EvidenceState,
  evidenceState,
  type EvidenceUploadState,
} from "./curses/evidence.ts";
export {
  type MoveWindowView,
  needsChoice,
  POWERUP_EFFECTS,
  type PowerupChoice,
  type PowerupEffect,
} from "./curses/powerup.ts";
// Deck builder (SCR-05b)
export { default as DeckBuilder } from "./deck/DeckBuilder.svelte";
export { default as DeckRatioBar } from "./deck/DeckRatioBar.svelte";
export type {
  DeckAdviceModel,
  DeckBucket,
  DeckBucketModel,
  DeckBuilderActions,
  DeckBuilderModel,
  DeckCardModel,
  DeckFilterModel,
  DeckGroupModel,
  DeckPresetModel,
} from "./deck/deck.ts";
export { default as DiceRoller } from "./dice/DiceRoller.svelte";
export { default as CoinFlip } from "./dice/CoinFlip.svelte";
export { COIN_SIDES, type CoinSide, type RollSource } from "./dice/dice.ts";
export { default as PauseOverlay } from "./pause/PauseOverlay.svelte";
export { default as RestPeriodScreen } from "./pause/RestPeriodScreen.svelte";
export { default as GameDayTimer } from "./pause/GameDayTimer.svelte";
export { default as PauseControl } from "./pause/PauseControl.svelte";
export { default as PauseSheet } from "./pause/PauseSheet.svelte";
export { default as DayStartTakeover } from "./pause/DayStartTakeover.svelte";
export {
  type DayStartLine,
  type FrozenClock,
  GAME_PAUSE_REASONS,
  type GamePauseReason,
  PAUSE_REASON_KEYS,
  type PositionCheck,
  type ResumeRequirement,
} from "./pause/pause.ts";
// Scoring and results (DS-12)
export { default as ScoreBoard } from "./results/ScoreBoard.svelte";
export { default as ScoreBreakdown } from "./results/ScoreBreakdown.svelte";
export { default as RunSummary } from "./results/RunSummary.svelte";
export { default as RunTimeline } from "./results/RunTimeline.svelte";
export { default as RunEndCard } from "./results/RunEndCard.svelte";
export { default as CountUp } from "./results/CountUp.svelte";
export {
  type AwardLine,
  type BreakdownRow,
  breakdownRows,
  type HandLine,
  type InProgressRun,
  mayShow,
  type PublicScore,
  RUN_ENDINGS,
  type RunEnding,
  type ScoreBoardModel,
  scoreBoardModel,
  type ScoreBoardRow,
  type ScoreBoardTeam,
  type ScoreView,
  timelineEntries,
  type TimelineEntry,
  type TimelineKind,
  type TimePrecision,
  visibleScore,
} from "./results/results.ts";
export {
  type CelebrationPlan,
  celebrationPlan,
} from "./results/celebration.ts";
// Corrections, disputes and the audit log (SCR-15)
export { default as CorrectionCard } from "./corrections/CorrectionCard.svelte";
export { default as DisputeCard } from "./corrections/DisputeCard.svelte";
export { default as CorrectionsPanel } from "./corrections/CorrectionsPanel.svelte";
export { default as CorrectionFlow } from "./corrections/CorrectionFlow.svelte";
export { default as AuditLog } from "./corrections/AuditLog.svelte";
export {
  type ApprovalLine,
  type AuditEntryView,
  type AuditGroup,
  CLOSED_DRAFT,
  type CorrectionsView,
  type DisputeState,
  type DisputeView,
  MINUTES_MAX,
  optionOf,
  type PendingView,
  PROPOSAL_KINDS,
  PROPOSAL_STEPS,
  type ProposalChoice,
  type ProposalDraft,
  type ProposalKindId,
  type ProposalKindOption,
  type ProposalStepId,
  type ProposalTarget,
  REASON_MAX,
  type RequestStatus,
  type RequestView,
  stepReason,
  targetOf,
} from "./corrections/corrections.ts";

export { default as MapView } from "./map/MapView.svelte";
export { default as MapSymbol } from "./map/MapSymbol.svelte";
export { default as MapLegend } from "./map/MapLegend.svelte";
export { default as LayerToggle } from "./map/LayerToggle.svelte";
export { default as FeatureDetail } from "./map/FeatureDetail.svelte";
export { default as MapControls } from "./map/MapControls.svelte";
export { default as MapSummary } from "./map/MapSummary.svelte";
export { default as MapAttribution } from "./map/MapAttribution.svelte";
export { default as MapScaleBar } from "./map/MapScaleBar.svelte";
export { default as LocationSimulator } from "./map/LocationSimulator.svelte";
export {
  type SimulatorAction,
  simulatorAction,
  type SimulatorKeyEvent,
  type SimulatorMode,
} from "./map/simulator.ts";
export { default as AnswerExplanationVisual } from "./map/AnswerExplanationVisual.svelte";
export { default as AnnotationLayer } from "./map/AnnotationLayer.svelte";
export { default as AnnotationToolbar } from "./map/AnnotationToolbar.svelte";
export { default as AnnotationEditor } from "./map/AnnotationEditor.svelte";
export { default as AnnotationList } from "./map/AnnotationList.svelte";
export {
  ANNOTATION_TOOLS,
  annotationCamera,
  type AnnotationDraft,
  type AnnotationInput,
  type AnnotationMark,
  type AnnotationPlacement,
  type AnnotationPurpose,
  type AnnotationShape,
  type AnnotationTool,
  closeDraft,
  describeAnnotation,
  draftsPoints,
  measuredM,
  stationNames,
  toolIcon,
  toolKey,
  undoDraft,
} from "./map/annotation.ts";
export { default as MapEditorShell } from "./map/MapEditorShell.svelte";
export { default as MapEditorLayer } from "./map/MapEditorLayer.svelte";
export { default as BorderEditor } from "./map/BorderEditor.svelte";
export { default as TransitPicker } from "./map/TransitPicker.svelte";
export { default as StationEditor } from "./map/StationEditor.svelte";
export { default as ValidationList } from "./map/ValidationList.svelte";
export { default as DraftStatus } from "./map/DraftStatus.svelte";
export { default as BuildStatus } from "./map/BuildStatus.svelte";
export { default as ExclusionEditor } from "./map/ExclusionEditor.svelte";
export { default as MapBasics } from "./map/MapBasics.svelte";
export { default as MapVersionList } from "./map/MapVersionList.svelte";
export {
  type BorderPart,
  type BorderPartMode,
  type BorderPartView,
  type BorderTool,
  type BoundaryResult,
  type BoundarySearchState,
  BUILD_STEPS,
  type BuildStep,
  type BuildView,
  type DraftSaveState,
  type EditorStationState,
  type EditorStep,
  EXCLUDE_REASONS,
  type ExcludeReason,
  type ExclusionView,
  type MapVersionRow,
  MAX_CHANGELOG_CHARS,
  nameLength,
  publishBlocker,
  type PublishState,
  sortedEntries,
  type StationFilter,
  type StationIssue,
  type StationView,
  type StepStatus,
  type TransitLineView,
  type TransitMode,
  type TransitSource,
  type TransitSystemView,
  type ValidationEntry,
  validationKey,
  type ValidationSeverity,
} from "./map/map-editor.ts";
export { areaMessage, unitsOf } from "./map/area.ts";
export { CameraFollow } from "./map/camera-follow.ts";
export { getMapViewContext, type MapViewContext } from "./map/map-context.ts";
export {
  defaultControls,
  MAP_CONTROLS,
  MAP_SOURCES,
  MAP_STATES,
  type MapAttributionEntry,
  type MapControl,
  type MapHandle,
  type MapPlayer,
  type MapSource,
  type MapState,
  mapTheme,
  measuredAt,
  playerInitial,
} from "./map/map.ts";
