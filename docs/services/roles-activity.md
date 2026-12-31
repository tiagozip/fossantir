# RolesActivityService

The eight `/multipass/api/roles/activity/recent` operations read a PostgreSQL-backed activity log written by role and role-set mutations. Results are newest-first, paginated by `pageSize` and `pageToken`, and filtered by role, role set, tracked template, or affected users. Activity entries retain the mutating user, timestamp, and the role update union consumed by Control Panel. The traced tests cover all eight routes, including unmatched filters and exhausted pages.

The router test creates both tracked and untracked roles in the same set: only tracked role mutations appear in its template feed.
