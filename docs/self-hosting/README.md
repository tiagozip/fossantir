# self-hosting

this guide gets a fossantir instance running for a team, behind a login. the other docs in this folder cover individual pieces:

- [auth.md](auth.md): login methods, sessions, admins and the auth tables
- [settings.md](settings.md): the Settings app, including personal API tokens
- [client-config.md](client-config.md): how the client is pointed at your origin
- [connectivity-config.md](connectivity-config.md): connectivity config

## requirements

- Bun (developed against 1.4)
- Docker with compose, for postgres

## start postgres

fossantir keeps its metadata, users and sessions in postgres. the repository's `compose.yml` runs postgres 17 on `127.0.0.1:5433`:

```sh
docker compose up -d --wait postgres
```

the server applies the migrations in `server/db/migrations/` on startup. to use a database of your own, set `FOSSANTIR_PG` to its url. a native postgres works too, Docker is not required: create a role and database, for example `createdb fossantir_mine`, and point `FOSSANTIR_PG` at it. an empty database gets the root folder and the Home folder on first start, and nothing else. set `FOSSANTIR_DEMO_DATA=1` before the first start to get the demo datasets, ontology and apps instead.

## unpack the client and install dependencies

```sh
bun scripts/unpack-duckdb.ts
bun install
```

the unpacker downloads the duckdb shards listed in `dist/manifest.json` from the GitHub release `bundles-2026-11-21` over HTTPS (falling back to `gh` if needed), then writes the client bundles to `bundles/frontend/`. budget 3.3 GB for the shards and about 7 GB for the unpacked files. those files never go into commits.

to fetch and unpack only some shards, pass their numbers or names, for example `bun scripts/unpack-duckdb.ts 0 1`. that is enough to check the download path, but the client only boots with all 61 shards unpacked. if another checkout on the same machine already has `bundles/frontend/`, a symlink to it works in place of unpacking: `ln -s /path/to/other/bundles/frontend bundles/frontend`.

## run it

```sh
bun run server/index.ts
```

the server listens on port 5173. these environment variables change its behavior:

| variable | what it does |
| --- | --- |
| `PORT` | port to listen on, 5173 by default |
| `FOSSANTIR_PG` | postgres url, `postgres://fossantir:fossantir@127.0.0.1:5433/fossantir` by default |
| `FOSSANTIR_PUBLIC_URL` | the url people use, for example `https://foundry.example.com`. passkeys, oidc redirect uris and `Secure` cookies are based on it |
| `FOSSANTIR_CORS_ORIGINS` | comma separated origins that may call `/api/v1/` and `/api/v2/` from a browser with a bearer token, for OSDK apps on another origin. empty by default, see `docs/guides/osdk.md` |
| `FOSSANTIR_OSDK_GENERATOR` | command that runs `@osdk/foundry-sdk-generator` for SDK generation, `bunx @osdk/foundry-sdk-generator@2.94.0` by default, see `docs/services/osdk-sdk.md` |
| `FOSSANTIR_SECRETS_DIR` | directory that `file:NAME` secret references read from |
| `FOSSANTIR_ADMIN_USERNAME`, `FOSSANTIR_ADMIN_PASSWORD` | admin account kept in sync on every start, see below |
| `FOSSANTIR_ADMIN_DISPLAY_NAME`, `FOSSANTIR_ADMIN_EMAIL` | optional details for that account when it is created |
| `FOSSANTIR_SMTP_URL`, `FOSSANTIR_SMTP_FROM` | optional outgoing mail, for example `smtp://user:pass@mail.example.com:587` (`smtps://` for implicit TLS, no STARTTLS). used for the newsletter signup welcome mail. nothing is sent when unset |
| `FOSSANTIR_DEVELOPER_MODE` | administrators can open `/workspace/developer/` and turn on developer mode by default. set to `0` to disable this permission stack-wide, see `docs/apps/developer-settings-app.md` |
| `FOSSANTIR_TRUST_PROXY` | set to `1` behind a reverse proxy so rate limits use `X-Forwarded-For` |
| `FOSSANTIR_DEMO_DATA` | set to `1` to seed the demo content on a fresh database: the Demo Project, the sample and tasking datasets, the demo ontology, welcome documents, reports, schedules and the Gotham chat channels. off by default. the test harness turns it on |
| `FOSSANTIR_DEMO_SEED` | set to `1`, together with `FOSSANTIR_DEMO_DATA=1`, to also seed the airline operations world under `Airline Ops` |
| `FOSSANTIR_SESSION_HOURS` | session length, 336 hours (14 days) by default |
| `FOSSANTIR_CONNECTOR_ALLOW_PRIVATE` | set to `1` to let sources, webhooks and OAuth token exchanges reach loopback, private and link-local addresses. off by default, see "who can create sources" below |
| `FOSSANTIR_FETCH_HOST`, `FOSSANTIR_FETCH_ORIGIN`, `FOSSANTIR_FETCH_TOKEN_PATH` | optional chunk fetch for a private capture setup, off unless all three are set and the deployment looks local, see below. leave them unset otherwise |

## chunk fetch is local only

the chunk fetch runs `ssh <host> curl` with the capture token read from `FOSSANTIR_FETCH_TOKEN_PATH` on that host, saves bundles that are missing from `bundles/frontend` after checking their sha256, and is meant for the person who owns that capture setup. it must never run on a shared or public instance, so `server/lib/chunk-fetch.ts` gates it twice.

at start, the setup is refused, and logged as `chunk fetch refused: <reason>`, when any of these holds:

- `FOSSANTIR_PUBLIC_URL` is set to anything other than a loopback host (`localhost`, `127.0.0.1`, `::1`).
- `FOSSANTIR_TRUST_PROXY=1`, which says the server sits behind a reverse proxy.
- the host is not a plain ssh host name, the token path has characters other than letters, digits and `._/~-`, or the origin is not an `https://host[:port]` origin with no path. nothing else reaches the ssh command line, and `ssh` is called with `--` before the host.

on every request that would trigger a fetch, it runs only when the socket peer is a loopback address, the `Host` header is a loopback host, and the request carries none of `X-Forwarded-For`, `X-Forwarded-Host`, `X-Forwarded-Proto`, `Forwarded` or `X-Real-IP`. any other request gets the normal "bundle not captured" 404 and never starts ssh. so a server listening on a lan or public address cannot be made to spend the token by a remote client, even with the variables set.

a reverse proxy running on the same machine adds forwarded headers, so a proxied instance never fetches. only a developer opening `http://localhost:<port>` directly does. `server/test/chunk-fetch.test.ts` covers the checks.

## check a fresh clone

this sequence was run end to end on 2026-11-26 in a temporary clone: `git clone`, `bundles/frontend` symlinked from another checkout, `bun install` (86 packages), a new empty database in `FOSSANTIR_PG`, `PORT=7203 bun run server/index.ts`, then headless Chromium opened `/workspace/compass`. it was redirected to `/login`, created the first admin through the setup form, chose "Continue to fossantir" on the passkey step, and landed on `/workspace/compass/home` with the file tree rendered, no 4xx or 5xx responses and no `[stub]` lines in the server log. the unpacker was checked separately with shard 0, which downloaded through `gh` and wrote 2,765 files with no bad hashes.

## create the first admin

open `http://localhost:5173`. you land on `/login`, and while the instance has no users it shows a form to create the first admin with a username and password. right after that you can register a passkey, or skip it.

for headless installs, set `FOSSANTIR_ADMIN_USERNAME` and `FOSSANTIR_ADMIN_PASSWORD` instead. on every start the server makes sure that account exists, is an active admin, and accepts that password. this is also how you get back in if you lock yourself out: set the two variables and restart.

`scripts/dev-supervise.sh` runs the server in a restart loop and exports `FOSSANTIR_ADMIN_USERNAME` (default `admin`) and a `FOSSANTIR_ADMIN_PASSWORD` read from `secrets/admin.pass`. `secrets/` is gitignored. keep the password file there and readable only by you.

the first admin always gets the user id that the seed data uses as its owner, so demo resources, if you turned them on, and any API tokens from older single-user installs belong to them.

## remove demo data from an existing instance

instances created before `FOSSANTIR_DEMO_DATA` existed, or started with it on, keep their demo content until you remove it. the purge removes only what the seed created, matched by its known rids and ids: the demo datasets with their files, branches, transactions and schemas, the demo link types and action type, the welcome documents, reports, issues, interventions, schedules, models and MCP apps, and the four default Gotham chat channels when nobody has posted in them. a demo folder such as Demo Project stays when it still holds something you made. users, groups, avatars, auth settings and chat messages are never touched. running it twice is safe.

with the server stopped:

```sh
FOSSANTIR_PG=postgres://... bun scripts/purge-demo-data.ts --dry-run
FOSSANTIR_PG=postgres://... bun scripts/purge-demo-data.ts
```

`--dry-run` prints how many items of each kind it would remove. on a running instance an admin can call `GET /fossantir/api/seed/purge-demo` for the same counts and `POST /fossantir/api/seed/purge-demo` to remove them. restart afterwards without `FOSSANTIR_DEMO_DATA=1`, or the boot seeders put parts of the demo back.

## configure login methods

signed in as an admin, the left sidebar shows three entries right below Support: Admin, Connections and Access. non-admins don't see them, and they get a 403 from the Control Panel, these apps and their APIs.

- Admin opens the Control Panel. Authentication lists password and passkey login as built-in providers, with any OIDC providers under them, and you can add, enable and remove providers there.
- Settings has the native Users and Groups screens. admins can pre-register users, create groups, change who is in a group and delete accounts. giving someone the Organization administrator role makes them an admin.
- Access opens an app for what the native screens don't cover: resetting passwords, signing users out, managing passkeys, listing active sessions and the full set of OIDC options (allowed email domains, creating accounts on first sign-in, default groups).

for an OIDC provider, register this redirect URI with your identity provider: `<FOSSANTIR_PUBLIC_URL>/login/oidc/<provider id>/callback`. the Access app shows the exact value in the provider's edit dialog. client secrets are never stored in the database. you enter a reference instead:

- `env:GOOGLE_CLIENT_SECRET` reads an environment variable
- `file:google-client-secret` reads `FOSSANTIR_SECRETS_DIR/google-client-secret`

## API tokens for agents and scripts

each user creates tokens in Settings, under Tokens. a token acts as the person who created it, with their permissions. admins can list and revoke everyone's tokens in the same screen.

send the token as a bearer header:

```sh
curl -H "Authorization: Bearer $FOSSANTIR_TOKEN" http://localhost:5173/multipass/api/whoami
```

`/multipass/api/whoami` tells you which user and token the server saw. a disabled, expired or revoked token gets a 401, and so does a malformed `Authorization` header, even when a browser cookie is also present.

## connections

connecting databases and other data sources is described in [data-layer.md](../data/data-layer.md). admins manage them in the Connections app, which is the Connections entry in the sidebar.

## who can create sources

Control Panel > Product has a "Who can create sources" setting for Data Connection sources. it has three options:

- everyone, the default
- admins only
- members of chosen groups, picked with the checkboxes under the select

admins can always create sources. the setting lives in the kv table under `source-creation-settings/state` and is also available at `GET` and `PUT /fossantir/api/admin/source-creation` with `{ creators: "everyone" | "admins" | "groups", groupIds: string[] }`. the client reads it as `globalPermissions.canCreateMagritteSourceV2`, and every source create endpoint checks it again on the server, see [data-connections.md](../services/data-connections.md).

a source makes the server open outbound connections, so every networked connector refuses targets that resolve to loopback, private, link-local, CGNAT or multicast addresses, including `169.254.169.254`. if your sources live on a private network, set `FOSSANTIR_CONNECTOR_ALLOW_PRIVATE=1`, and consider restricting who can create sources at the same time, since anyone who can create one can then reach that network from the server.

## backups

back up two things together:

```sh
docker compose exec -T postgres pg_dump -U fossantir -Fc fossantir > fossantir.dump
tar czf fossantir-data.tgz server/data
```

postgres holds users, sessions, tokens, login methods and resource metadata. `server/data/` holds files the server still writes to disk, such as dataset files and app state. to restore, load the dump with `pg_restore --clean -d fossantir` and unpack the archive into `server/data/` before you start the server.

## behind a reverse proxy with https

run fossantir on localhost and put a proxy in front that terminates TLS. set `FOSSANTIR_PUBLIC_URL` to the https url and `FOSSANTIR_TRUST_PROXY=1`. the proxy has to pass websocket upgrades and the `Host` and `X-Forwarded-*` headers. with Caddy:

```
foundry.example.com {
	reverse_proxy 127.0.0.1:5173
}
```

with nginx:

```nginx
server {
	listen 443 ssl;
	server_name foundry.example.com;
	client_max_body_size 512m;
	location / {
		proxy_pass http://127.0.0.1:5173;
		proxy_http_version 1.1;
		proxy_set_header Upgrade $http_upgrade;
		proxy_set_header Connection "upgrade";
		proxy_set_header Host $host;
		proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
		proxy_set_header X-Forwarded-Proto $scheme;
		proxy_read_timeout 1h;
	}
}
```

once the site is on https, session cookies get the `Secure` flag, and passkeys are bound to that hostname. passkeys registered under `localhost` won't work on the public hostname, so register them again there.
