# Tasking board example app

`examples/apps/tasking/` is a small hosted app that fossantir serves itself. it is plain HTML, CSS and a module script, with no build step. it talks only to the public Ontology API v2 and the actions log, so it is also a working example of an app built on fossantir's public API.

open `http://localhost:<port>/example-apps/tasking/` after logging in. the `example-apps` service in `server/services/example-apps.ts` serves `index.html`, `app.js` and `style.css` from `examples/apps/<name>/`. file names must match `[a-z0-9-]+.(html|js|css)`, so no other path can be read.

## Data model

the first request to the app runs `registerTaskingSeed` from `server/lib/tasking-seed.ts`. it adds a `Tasking` folder under the demo project and two datasets, which become object types through the usual dataset backed ontology:

- `tasks` with `task_id`, `title`, `description`, `status` (`todo`, `in_progress` or `done`), `assignee`, `linked_type`, `linked_key`, `due_date` and `created_at`. three seed rows link to the `airports` objects `JFK` and `LAX`.
- `task_comments` with `comment_id`, `task_id`, `author`, `body` and `created_at`.

the seed is idempotent and only adds datasets that are missing.

## Calls the app makes

- board: `POST /api/v2/ontologies/default/objects/tasks/search`.
- new task: `POST .../actions/create-tasks/apply`.
- status and assignee changes: `POST .../actions/modify-tasks/apply` with `objectRid` set to the task id.
- comments: `POST .../objects/task_comments/search` filtered by `task_id`, and `create-task_comments/apply`.
- linked object: `GET .../objects/<linked_type>/<linked_key>`.
- audit trail: `POST /actions/api/actions/log/object/batch` with the task's locator. every create and modify is an action record, so the trail lists the action type, the parameters it changed and who applied it when.

the link between a task and an object is two plain properties instead of a link type, because fossantir has no way yet to declare a link type between dataset backed types at runtime.

`server/test/tasking-app.test.ts` covers serving, seeding, the create, modify and comment actions, duplicate rejection and the audit log.
