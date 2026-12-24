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
  formatDistance,
  formatDuration,
  formatInstant,
  formatRelativeTime,
  type FormatStyle,
  formatZoned,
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
export type { RulesBlock } from "./reference/rules.ts";
export { default as MediaViewer } from "./media/MediaViewer.svelte";
export type { MediaItem, MediaKind } from "./media/media.ts";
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
