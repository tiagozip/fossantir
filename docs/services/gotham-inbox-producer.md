# gotham inbox producer

`server/services/gotham-inbox-producer.ts` implements the public Gotham REST endpoint `POST /api/gotham/v1/inbox/messages?preview=true` (public API reference page "Send Inbox Messages"). External systems use it to push alerts into users' Inbox.

## Contract

- The endpoint is in preview. Without `preview=true` it returns 400 `ApiFeaturePreviewUsageOnly`.
- The caller must belong to the group named `External Inbox Alert Producers` (case-insensitive), or it gets 403. Session cookies and bearer tokens both work, through the normal auth path.
- Request: `{ messages: SendMessageRequest[] }`. Each message has `sender.displayName`, `title.value`, an optional `body { value, formatStyle }` with `formatStyle` one of `UNFORMATTED`, `PREFORMATTED`, `MARKDOWN`, a required `security { portionMarkings: string[] }`, and `groupRecipients [{ name, realm? }]`. The only realm is `fossantir`.
- Validation runs on every message before any is stored. One bad message returns 400 `Inbox:InvalidSendMessageRequest` with `messageIndex`, `field` and `reason`, and nothing is sent.
- Response: `{ responses: [{ sourceId }], failures: [{ sourceId, reason }] }`. `sourceId` is a deterministic UUID derived from producer, sender, title, body, markings and recipient groups. Resending an identical message gives `CONFLICTING_SOURCE_ID` and stores nothing.

## Storage

Each message is fanned out to one `gotham_items` row of kind `inboxmessages` per active member of the recipient groups, with `created_by` set to the recipient. This reuses the private read path of subscription alerts, so other users get 404. The row data carries `key: external:<sourceId>`, `alertType: external`, `formatStyle`, `markings`, `from`/`feed` from the sender, and an empty `href`.

## Inbox

`web/gotham/inbox.tsx` lists these rows under Subscription alerts, in the feed group "External alerts". The detail pane shows markings, renders the body as Markdown (the chat inline renderer), monospace or plain text, and hides "Open in" in the toolbar and in the context menu because the message has no destination. Read, star and archive state goes through `notifications` like every other message.

## Not covered

User recipients, portion-marking validation against a classification banner, and enforcing markings on read.
