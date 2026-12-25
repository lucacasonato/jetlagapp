import SwiftUI

typealias RunState = RunActivityAttributes.ContentState

/// The run clock. It counts with the system's timer text, so it ticks on the
/// Lock Screen without the app sending updates.
struct RunClockText: View {
    let clock: RunState.Clock

    var body: some View {
        switch clock.direction {
        case .up:
            // A bounded range: an open-ended one reserves the width of the
            // longest possible time and clips the digits. A run ends within a day.
            Text(timerInterval: clock.at...clock.at.addingTimeInterval(24 * 3600), countsDown: false)
        case .down:
            // Stops at zero instead of counting on.
            Text(timerInterval: Date.now...max(clock.at, Date.now), pauseTime: clock.at, countsDown: true)
        }
    }
}

struct RoleBadge: View {
    let role: RunState.Role
    var size: CGFloat = 32

    var body: some View {
        Image(systemName: RunStyle.glyph(role))
            .font(.system(size: size * 0.5, weight: .semibold))
            .foregroundStyle(RunStyle.onAccent)
            .frame(width: size, height: size)
            .background(RunStyle.accent(role), in: Circle())
            .accessibilityHidden(true)
    }
}

/// "Sharing location" or "Sharing stopped", always with an icon next to the colour.
struct SharingLabel: View {
    let sharing: RunState.Sharing
    var showsText = true

    var body: some View {
        HStack(spacing: 5) {
            Image(systemName: RunStyle.sharingGlyph(sharing))
                .font(.caption.weight(.semibold))
                .accessibilityHidden(true)
            if showsText {
                Text(RunText.sharing(sharing))
                    .font(.caption.weight(.medium))
                    .lineLimit(1)
            }
        }
        .foregroundStyle(RunStyle.sharingColor(sharing))
    }
}

struct DeadlineRow: View {
    let deadline: RunState.Deadline

    var body: some View {
        if let title = RunText.message(deadline.messageKey) {
            HStack(spacing: 8) {
                Image(systemName: "timer")
                    .font(.subheadline)
                    .foregroundStyle(RunStyle.secondary)
                    .accessibilityHidden(true)
                Text(title)
                    .font(.subheadline)
                    .foregroundStyle(RunStyle.secondary)
                    .lineLimit(1)
                Spacer(minLength: 8)
                Text(timerInterval: Date.now...max(deadline.at, Date.now), pauseTime: deadline.at, countsDown: true)
                    .font(.subheadline.weight(.semibold))
                    .monospacedDigit()
                    .foregroundStyle(RunStyle.primary)
                    .multilineTextAlignment(.trailing)
            }
            .accessibilityElement(children: .combine)
        }
    }
}

/// The line under the clock: the pending deadline, or what to do when sharing stopped.
struct RunFooter: View {
    let state: RunState

    var body: some View {
        if state.sharing == .stopped {
            Text(RunText.resume)
                .font(.subheadline.weight(.medium))
                .foregroundStyle(RunStyle.attention)
        } else if let deadline = state.deadline {
            DeadlineRow(deadline: deadline)
        }
    }
}

/// The Lock Screen card and the banner.
struct RunLockScreenView: View {
    let state: RunState

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 12) {
                RoleBadge(role: state.role, size: 36)
                VStack(alignment: .leading, spacing: 1) {
                    Text(RunText.role(state.role))
                        .font(.headline)
                        .foregroundStyle(RunStyle.primary)
                    Text(RunText.phase(state.phase))
                        .font(.subheadline)
                        .foregroundStyle(RunStyle.secondary)
                }
                Spacer(minLength: 8)
                SharingLabel(sharing: state.sharing)
            }
            .accessibilityElement(children: .combine)

            if let clock = state.clock {
                VStack(alignment: .leading, spacing: 2) {
                    Text(RunText.clock(clock.direction))
                        .font(.caption)
                        .foregroundStyle(RunStyle.secondary)
                    RunClockText(clock: clock)
                        .font(.system(.largeTitle, design: .rounded, weight: .semibold))
                        .monospacedDigit()
                        .minimumScaleFactor(0.7)
                        .lineLimit(1)
                        .foregroundStyle(RunStyle.primary)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                .accessibilityElement(children: .combine)
            }

            RunFooter(state: state)
        }
        .padding(.horizontal, 18)
        .padding(.vertical, 16)
    }
}
