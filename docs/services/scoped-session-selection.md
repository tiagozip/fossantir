# Scoped session selection

Multipass `/sessions/selection` lists the organization's persisted definitions and accepts a tagged `unscoped` or `definition` selection. `/sessions/selection/v2` reads the current selection. Selections are stored by session id (or user id when there is no session); selecting a missing definition returns 404. `/sessions/definitions/current` resolves the selection and returns `notFound` if the definition is subsequently deleted.

The v2 read is session-specific: two sessions of the same user can have different selections. `server/test/scoped-session-selection.test.ts` also verifies that an explicit reset clears the original session's selection. The v2 reads show PostgreSQL activity in the trace.
