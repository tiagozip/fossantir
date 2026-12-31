# pltcorp communications

`palantirCommunicationsApi` maps to `/palantir-communications/api` in `docs/reference/endpoints.json`. the client has no REST contract under this prefix. the endpoint key is only read as a feature flag: the What's New dialog shows the newsletter toggle and the notifications settings page shows the "Updates and news" tab when `palantirCommunicationsApi` is present. the module claims the prefix and answers every path with a Conjure 404, `errorName: "PltcorpCommunications:EndpointNotFound"`, which is correct because nothing calls it.

the real traffic is GraphQL through `/graphql-gateway/api/bulk`, handled in `server/services/graphql-gateway.ts`:

- `CommunicationChannelsQuery` reads `communicationChannelCategories { channels { id name description subscribed } }` and `me.organization.enrollment.administratorCommunicationControls.disallowedCommunicationChannels { id }`. the disallowed list is empty.
- `UpdateCommunicationChannels` calls `updateCommunicationChannelsSubscription(subscribeTo, unsubscribeFrom)` and returns every channel. ids that are not known channels are ignored.

there is one channel, `ANNOUNCEMENTS_GENERAL`, in one category. subscription state is stored in the `graphql-gateway` kv under `subscribed-channels` and survives restarts.

the newsletter channel identifier is `ANNOUNCEMENTS_GENERAL`. the GraphQL gateway resolves the whole flow (`server/services/graphql-gateway.ts`):

- `communicationChannelCategories` returns one `Announcements` category with the `ANNOUNCEMENTS_GENERAL` channel. `me.organization.enrollment.administratorCommunicationControls.disallowedCommunicationChannels` is empty.
- `updateCommunicationChannelsSubscription` applies `subscribeTo` and `unsubscribeFrom`. `setSubscribedCommunicationChannels` replaces the whole set. the subscribed ids persist in kv (`graphql-gateway/subscribed-channels`) across restarts.
- the What's New dialog newsletter toggle reads and writes this state: a browser check showed the persisted subscribed state on open, and clicking the toggle sent `UpdateCommunicationChannels` and showed the unsubscribe toast.

no REST subscription routes exist under this prefix. `server/test/narrative.test.ts` runs the client's persisted operations.

verified in a browser: `/workspace/settings/notifications`, "Updates and news" tab, toggling the newsletter box shows "Subscription updated successfully." and the state is still on after a reload. tests are in `server/test/communications.test.ts`.
