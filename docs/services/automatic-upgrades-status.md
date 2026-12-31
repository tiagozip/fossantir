# Automatic upgrades status

`AutomaticUpgradesStatusService` is served under `/marketplace/api/automation/status/block-set-installations/{installationRid}`.

Status is computed from the persisted installation and its automation settings. A disabled installation reports an `automationDisabled` constraint; an enabled installation reports `processing`. `resume` enables automatic upgrades, records the resume time in PostgreSQL, and subsequent settings changes immediately affect the computed status. Unknown installation rids return a resource-not-found response.
