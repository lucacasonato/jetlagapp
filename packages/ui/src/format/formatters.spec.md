# Formatters

Shared `Intl` formatting (04 §5.1). The output is a message parameter or the
text of a number display, never a finished sentence. Pure functions take a
`FormatContext` first (`formatDuration(c, d)`). `getFormatters()` returns the
same functions bound to the current locale, unit system and time zone, for use
in a component.

| Function             | Input                    | Notes                                                                                                         |
| -------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------- |
| `formatDuration`     | `Temporal.Duration`      | `@jetlag/i18n`'s `:jl:duration`: rounded, `Intl.DurationFormat`, styles `long`, `short`, `narrow`, `digital`. |
| `formatInstant`      | `Temporal.Instant`       | The room's zone, or `zone: "device"`.                                                                         |
| `formatZoned`        | `Temporal.ZonedDateTime` | Moved to the room's zone, or the device's.                                                                    |
| `formatDistance`     | `PairedLength` or metres | A rules value takes the unit system's member and is not converted (D8). Metres are converted.                 |
| `formatRelativeTime` | target, now              | Largest of days, hours, minutes, seconds.                                                                     |
| `formatCount`        | number                   | Locale digits and grouping.                                                                                   |
| `formatBytes`        | bytes                    | Decimal units (1 MB = 10^6 bytes).                                                                            |

Inside a game the unit system and the time zone come from `GameContext`.
Outside, the locale picks the units and the device picks the zone. No function
takes a per-user unit or zone.

Needs `Intl.DurationFormat` (Chrome 129, Safari 18.4, Firefox 136) and a global
`Temporal` (`loadTemporal()` from `@jetlag/time`).
