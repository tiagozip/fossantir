# Carbon configuration writes

Legacy workspace creation and update already share the PostgreSQL implementation with V2. Creation accepts displayMetadata and configuration and returns `{workspace}`. Update requires expectedCurrentVersion and returns `{newVersion}`, rejecting stale writes with 409. Exact legacy paths now have write/readback tests and PostgreSQL operation traces. Organization editor updates accept `groupsWhoAreEditors`, deduplicate the group IDs, persist them in PostgreSQL, and are verified by reading the editor configuration back.
