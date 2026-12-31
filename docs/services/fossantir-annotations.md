# fossantir-annotations

This is a fossantir-only service with no pltcorp client contract behind it. It lives in `server/services/fossantir-annotations.ts` under `/fossantir/api/annotations` and keeps its state in the `kv` table (namespace `fossantir-annotations`, key `state`).

## Comment threads on objects

Threads attach to any rid string, so datasets, ontology objects and anything else can carry them.

- `GET /objects/<rid>` returns `{ objectRid, threads: [{ threadId, resolved, notes }] }`.
- `POST /objects/<rid>/threads` with `{ text }` starts a thread and returns the first note with status 201.
- `POST /objects/<rid>/threads/<threadId>` with `{ text }` replies.
- `PUT /objects/<rid>/threads/<threadId>/resolve` with `{ resolved }` resolves or reopens the thread. A missing `resolved` means true.

`@username` in a note resolves against the user principals. Each mentioned user other than the author gets a `fossantir-annotations:mention` notification through the notifications service. `GET /mentions` lists the notes that mention the current user.

## Briefings

A briefing has a title and an ordered list of items. An item is `{ kind: "object", objectRid, title? }`, `{ kind: "map", lat, lon, zoom?, label? }` or `{ kind: "note", text }`.

- `GET /briefings` and `POST /briefings` list and create. Creation returns a `shareToken`.
- `GET`, `PUT` and `DELETE /briefings/<id>` read, update the title or items, and delete.
- `GET /shared/<shareToken>` returns the briefing without its token.

Object items come back with their current threads inlined, so a briefing always shows the latest discussion.

## Hosted app

`examples/apps/briefings/index.html` is served at `/fossantir/api/annotations/app`. With no query it lists briefings, `?id=<id>` shows one with a comment box per object, and `?share=<token>` shows the read-only shared view. Maps embed OpenStreetMap around the item's coordinates.

Tests are in `server/test/fossantir-annotations.test.ts`.
