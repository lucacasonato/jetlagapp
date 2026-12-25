import ActivityKit
import SwiftUI
import WidgetKit

/// The run Live Activity (05 §8.1, 03 §7.3): role, run clock, the pending
/// deadline and whether location is shared. Tapping it opens the app.
struct RunLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: RunActivityAttributes.self) { context in
            RunLockScreenView(state: context.state)
                .activityBackgroundTint(RunStyle.background)
                .activitySystemActionForegroundColor(RunStyle.primary)
        } dynamicIsland: { context in
            let state = context.state
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    HStack(spacing: 8) {
                        RoleBadge(role: state.role, size: 28)
                        VStack(alignment: .leading, spacing: 0) {
                            Text(RunText.role(state.role))
                                .font(.subheadline.weight(.semibold))
                            Text(RunText.phase(state.phase))
                                .font(.caption)
                                .foregroundStyle(RunStyle.secondary)
                        }
                    }
                    .accessibilityElement(children: .combine)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    SharingLabel(sharing: state.sharing, showsText: false)
                        .font(.title3)
                        .accessibilityLabel(RunText.sharing(state.sharing))
                }
                DynamicIslandExpandedRegion(.center) {
                    if let clock = state.clock {
                        RunClockText(clock: clock)
                            .font(.system(.title, design: .rounded, weight: .semibold))
                            .monospacedDigit()
                            .lineLimit(1)
                            .frame(maxWidth: .infinity)
                    }
                }
                DynamicIslandExpandedRegion(.bottom) {
                    RunFooter(state: state)
                }
            } compactLeading: {
                Image(systemName: RunStyle.glyph(state.role))
                    .foregroundStyle(RunStyle.accent(state.role))
                    .accessibilityLabel(RunText.role(state.role))
            } compactTrailing: {
                if state.sharing == .stopped {
                    Image(systemName: RunStyle.sharingGlyph(.stopped))
                        .foregroundStyle(RunStyle.attention)
                        .accessibilityLabel(RunText.sharing(.stopped))
                } else if let clock = state.clock {
                    RunClockText(clock: clock)
                        .font(.system(.subheadline, design: .rounded, weight: .semibold))
                        .monospacedDigit()
                        .frame(width: 54)
                }
            } minimal: {
                Image(systemName: RunStyle.glyph(state.role))
                    .foregroundStyle(RunStyle.accent(state.role))
                    .accessibilityLabel(RunText.role(state.role))
            }
            .keylineTint(RunStyle.accent(state.role))
        }
    }
}

@main
struct JetlagWidgets: WidgetBundle {
    var body: some Widget {
        RunLiveActivity()
    }
}
