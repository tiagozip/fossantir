# fforms

`/workspace/fforms/` is the Forms app (client `applicationId` `fforms`, main chunk `2e670b521b13da585ce751cac62d83a0e22aa162276d4d4420f7bed95b614a81.js`). the backend is `fforms-server`, see `docs/services/fforms.md`.

## shell

`har/shells-new/fforms.html` is the tenant's "Permission denied" page, but it still carries the `x-workspace-application-entry-manifests` meta for the `fforms` entrypoint, and every asset it lists is in the corpus. `server/shells/fforms.html` was built from it:

- `<base href="/workspace/fforms/">`, the manifest's 36 scripts and its stylesheets, and the `form.ico` icon.
- the captured env data names the real tenant host, so the `page-environment-data`, `has-platform-access`, `entry-manifests` and `user-configuration` metas and the body come from `server/shells/hubble.html` (sanitized to `foundry.example.com`). the other metas come from the capture.
- every captured shell lists `/fforms` in `disabledApplicationRoutes` and has no `applicationRoutes.fforms`, so links to forms from Compass and other apps stayed dead. `server/index.ts` now drops `/fforms` from that list and adds `"fforms":"/workspace/fforms"` to `applicationRoutes` in every served shell.

## routes

from the bundle: `/splash`, `/create-form/new{?name,parent}`, `/edit-form/{formId}{/view}`, `/edit-form/{formId}/v/{version}{/view}`, `/f/new/{formId}`, `/f/edit/{formId}/{objectId}` and the `/v1/entry/{formId}/...` entry routes.

## compass

created forms are compass resources of type `fforms-form` (rid `ri.fforms.main.form.<uuid>`, which the Compass client already reads as `fforms`/`form`) inside their `parentFolderRid`. a form whose parent is not a folder or project is stored but not listed. Compass labels it "Form" from the captured action registry and opens it at `/workspace/fforms/f/new/{rid}`. the gateway `applicationPaths` points to `/workspace/fforms/edit-form/{rid}`. renaming in Compass changes the name the definitions return. deleting the form removes the resource. derived forms (one per dataset) are not listed.

## verified

with Playwright on a private database: `/workspace/fforms` and `/workspace/fforms/create-form/new?parent=…` render the "Create a new form" chooser. "Create form and decide later" posts `forms/v1/create` with no `name`, and that now defaults to "Untitled form" instead of a 400. the editor then opens with File, Help, Save, Publish version and Share and loads definitions, metadata and permissions. the Compass project view lists the form with type "Form", and clicking it opens the entry page, which shows the "no published version" state. `server/test/fforms.test.ts` covers the listing and `server/test/fforms-shell.test.ts` the shell and route rewrite.

entry with an attachment, also with Playwright: a form published with a Text field and an Attachments field (`options.uploadFolder` set to a project) renders on `/f/new/{formId}`. choosing a file posts `entries/v1/{formId}/attachment/create`, and the field then shows the filename. Submit posts `entries/v1/bulk/create` with the rid as a `stringValue` and shows "Form submitted successfully". the project then lists the file under its name, and `/blobster/api/salt/{rid}` still serves the bytes after a server restart.

permissions, also with Playwright. a new user is given `compass:view` on `proj-demo`, and a second user gets no grant. root opens `/edit-form/{formId}` and sees the editor (Save, Publish version, Share). the viewer sees "No permissions to edit the form definition", from all-false `permissions/v1/form` flags. the stranger sees "Could not load the form", because the definition answers 404.
