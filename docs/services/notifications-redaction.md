# notification redaction settings

The client calls `NotificationsSettingsService` through `notificationsApi`. GET and PUT `/notifications/api/settings/redaction/{organizationRid}` round-trip `{redactionSetting}` in the existing Postgres kv store, keyed by organization. An unset organization returns `redactionSetting: null`. The setting includes allowEveryone, allowedDomains, allowedGroups, allowIssuesEmailsForEveryone and allowOverrideNotificationRedaction. This is configuration storage, not an implementation of email delivery redaction.

`server/test/notifications-redaction.test.ts` routes GET and PUT through the router dispatcher and verifies writes directly against kvGet, replacement and organization isolation across updates; both routes trace Postgres activity.

A caller who belongs to one or more organizations gets 403 when reading or writing the setting of any other organization. Writes also require the organization administrator role.
