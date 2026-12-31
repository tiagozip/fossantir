# stemma git transport

`/stemma/git/<repository rid>[.git]/...` serves git smart http for code repositories. `git clone`, `fetch` and `push` work against `http://host/stemma/git/ri.stemma.main.repository.demo-transforms.git`.

## endpoints

- `GET /info/refs?service=git-upload-pack|git-receive-pack`
- `POST /git-upload-pack`
- `POST /git-receive-pack`

The dumb protocol is refused with 403, unknown repositories answer 404.

## how it works

`server/lib/git-transport.ts` rebuilds a bare repository in a temp dir from the in-memory repo in `server/lib/code-repo.ts` using `git fast-import`. Each commit is written with its stored author, committer, message and full file snapshot, so the same repo state always produces the same git shas. The result is cached per repository and rebuilt when branches, tags or the commit count change. Requests are then handed to `git http-backend` with the CGI environment through `Bun.spawn`, and the CGI response is converted back to a `Response`. Work on one repository is serialised.

After a successful `git-receive-pack` the new commits are read back with `git log`, `ls-tree` and `cat-file`, stored with `storeCommits` and keyed by their git sha, and each changed ref is applied: new and moved branches (`createBranch`, or delete plus create, with a holder branch when the default branch moves), deleted branches, and tags. Branch and tag deletes are imported too.

## auth

The credentials are an access token or session jwt. Basic auth is accepted with the token as the password, or as the username when the password is empty. A `Bearer` header is accepted as well. Both go through `authenticate` in `server/lib/auth.ts`. Missing or bad credentials answer 401 with `WWW-Authenticate: Basic realm="fossantir git"`.

## limits

- `server/index.ts` hands `/stemma/git/` straight to `handleGit` before its own bearer check, under the git user's context, and audits the request. so a stock `git clone http://user:token@host/stemma/git/<rid>.git` works: git gets the `WWW-Authenticate: Basic` challenge on the first anonymous request and retries with the url credentials.
- Repository contents are utf8 text snapshots, so binary files are lossy, file modes are always 100644, and commit messages lose trailing blank lines.
- Tags are lightweight. Annotated tag objects are not stored.
- Any authenticated user may push to any code repository. There is no per repository permission check yet.
- A force push that cannot be applied is logged and the next request rebuilds the bare repository from the stored state.
- `pushListeners` in `server/lib/git-transport.ts` is called with the repository, the user and the ref updates after each push. Pull requests have no hook mechanism today, so nothing is wired to it yet.
- Pushed commits are not checked by the security rules in `code-security`.

## tests

`server/test/stemma-git-transport.test.ts` starts the server, clones the seed repository, pushes a new branch, checks the branch and commit in the repo api, clones again and compares shas, fast-forwards `master`, deletes a branch, checks the 401 challenge, and does a plain `git clone` with basic credentials in the url through the running server, which must fail with a wrong password. It skips when `git` is not installed.
