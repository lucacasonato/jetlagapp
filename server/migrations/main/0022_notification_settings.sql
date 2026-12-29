-- The notification settings of a person (SCR-16, 03 §2.5 P4, §7.4): which
-- categories they switch, their quiet hours and whether the lock screen hides
-- details. JSON of `NotificationSettings` in `@jetlag/api`. NULL until the
-- person saves the settings: the defaults apply. The server reads it for every
-- push it sends.
ALTER TABLE users ADD COLUMN notification_settings TEXT
  CHECK (notification_settings IS NULL OR json_valid(notification_settings));
