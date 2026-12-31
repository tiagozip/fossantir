# Carbon resource updates

The four ResourceUpdatesReadService routes now read PostgreSQL content records. GET resource returns `{updates: {welcomePage}, userLastSeen}`; GET content returns `{content}` or 404. POST new filters active content by the supplied ISO timestamp (also accepts lastSeen/userLastSeen objects). POST all filters by filterToArchivedOnly and returns tagged welcomePageUpdateContent elements with archivedAt for archived records.

The existing client write contract, PUT resource-updates/resourceRid/write with `{updates: [archivableWelcomePageUpdateContent]}`, supplies records. Content IDs cannot move between resources. Tests write two small records, retrieve content, distinguish active/archived records, and verify timestamp filtering and resource isolation. All four reads trace PostgreSQL state. Pagination and optimistic lastRead write conflicts remain follow-up work.
