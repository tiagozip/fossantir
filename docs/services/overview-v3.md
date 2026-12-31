# Data health overview v3

`POST /data-health/api/overview/v3/filter` reads the shared health-check state and filters reports by check names, statuses, datasets, participants and branch IDs before paging. Page size and token are query parameters. Its response is `{reports, pageToken}`. The neighboring sorted endpoint uses the same filter and adds ordering.
