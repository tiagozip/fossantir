# cipher-app

Cipher is the `bellaso-app` entrypoint, served at `/workspace/cipher-app` from `server/shells/cipher-app.html`. Its jsonp global is `foundryBellasoAppJsonpFunction` and its runtime is `d527d4f1…`. The backend is the `bellaso` service, see [bellaso.md](../services/bellaso.md).

## Routes

The client router has `/cipher-channel/create`, `/cipher-channel/:rid`, `/cipher-license/:rid` and `/splash`. It has no route for `/`, so the bare app url renders an empty main area in Foundry as well. The server redirects `/workspace/cipher-app` and `/workspace/cipher-app/` to `/workspace/cipher-app/splash`, the same way `/workspace/templates` goes to its splash page.

| url | state |
| --- | --- |
| `/workspace/cipher-app` (redirects to `/splash`) | renders, no chunk 404s, no console errors, no stubs |
| `/workspace/cipher-app/cipher-channel/create` | renders the creation wizard |
| `/workspace/cipher-app/cipher-channel/<rid>` | error boundary, see below |
| `/workspace/cipher-app/cipher-license/<rid>` | error boundary, see below |

## Splash page

The splash page header has the app title, a Marketplace button, "New cipher channel" and Help. The body is the shared Recents and Favorites table. It runs the persisted `SplashTableQuery` with `resourceTypes: ["CIPHER_CHANNEL", "CIPHER_LICENSE"]` against the graphql gateway. The gateway used to name these types `BELLASO_CIPHER_CHANNEL` and `BELLASO_CIPHER_LICENSE`, which the client never sends, so the table stayed empty. They are now `CIPHER_CHANNEL` and `CIPHER_LICENSE`.

Creating a channel or a license records a view for the creator, the same way evals suites and solution design diagrams do, so both show in Recents right away. The channel page cannot send its own `viewEvent` while it is broken.

The r11 browser recheck swept `/workspace/cipher-app` with a fresh Postgres database, first empty and then after creating a channel and a license through the Bellaso REST endpoints. Both sweeps had zero chunk 404s, console errors, failed responses and `[stub]` calls. In the populated check, `POST /graphql-gateway/api/bulk` returned 200 for `SplashTableQuery` and Recents showed both names, their folder path and links with the RIDs returned by Bellaso. `server/services/bellaso.test.ts` exercises the same persisted operation and checks both rows' names and links.

## Rebuilt chunks

`scripts/shell-chunks/build-chunks.cjs cipher-app` rebuilds these, and `server/lib/shell-chunks.ts` serves them from `patches/cipher-app/`:

- the workspace chrome set that every app shares: 86019, 92582, 57735, 54748, 53707, 31131 and 88525
- 80914, the `SplashPage` entry (module 739092), harvested from other apps
- 38513 with module 692139, which the splash page imports for `MarketplaceRecentInstallationsPopover` and `MarketplaceExamplesCard`. 43554, 53695, 65441 and 78629 are empty pushes in the same group

No bundle in the corpus ships module 692139 under these export names. The only donor with the same exports is a code-workspaces splash module, and its dependency graph pulls modules that are not in the corpus, so it fails on load. The builder now accepts a `synthesize` source per entry, and 692139 is a small module built from the app's own react (222255) and blueprint (102227) modules. The popover is a minimal Marketplace button that links to `/workspace/marketplace`. The examples card renders nothing, which matches an empty Marketplace.

## Not working

- the channel and license pages throw `Cannot read properties of undefined (reading 'split')` inside the app bundle before the header renders, and the header's `ResourceTitleContainer` (module 371387) lives in chunk 51416, for which the builder finds no donor
- the wizard's folder picker group also asks for chunk 53695, which is now an empty push, so that picker still lacks its modules
