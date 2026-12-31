# code-environment-executor

`/code-environment-executor/api` runs the python and bash that AIP Analyst code tools produce. the module is `server/services/code-environment-executor.ts` and the shell injects the path as `codeEnvironmentExecutorApi`.

## endpoints

all routes sit under `/executor` and need a signed in user.

- `POST /session` returns `{fsId}`. each session is a directory under `<FOSSANTIR_CODE_ENV_DIR>/sessions/<uuid>`, registered in postgres with its owning user. file operations and deletion require the owner.
- `POST /session/execute` takes `{environment, fsId, command: {type: "bash", bash: {command}}}` and runs the command with `bash -c` in the session directory. the result is `{type: "success", success: {commandOutput: {exitCode, stdout, stderr}}}`, or `{type: "failed", failed: ...}` with `timedOut` or `outputLimitsExceeded`.
- `POST /execute` and `POST /v2/execute` run one command in a throwaway session.
- `POST /session/delete` and `POST /session/hard-delete` take `{fsId}` and return 204.
- `GET /session/{fsId}/files` returns `{files: {path: {sizeBytes, mediaType}}}`.
- `POST /session/{fsId}/files` takes `{paths}` and returns each file as base64 binary content.
- `PUT /session/{fsId}/files?path=&mediaType=` writes the raw body to `path` and returns 204. the cap is 100MB.

errors use `CodeEnvironmentExecutor:SessionNotFound` (404), `InvalidCommand`, `InvalidPath` and `FileTooLarge` (400), and `ExecutionDisabled` (403).

the client uploads a small `Analyst runtime` directory, then runs `python3-warmed-daemon` for user code. the server puts a `python3-warmed-daemon` wrapper that execs `python3` on `PATH`. a run counts as successful when `exitCode` is 0.

## safety

this is not a sandbox. commands run as the server user with a minimal environment, a per-session working directory, a timeout, stdout and stderr caps of 1MB each, and path checks that reject `..` and symlinks leaving the session. a command can still read anything the server user can read and use the network. by default only admins can execute.

| variable | default | meaning |
| --- | --- | --- |
| `FOSSANTIR_CODE_EXECUTION` | `admin` | `admin`, `all`, or anything else to disable |
| `FOSSANTIR_CODE_ENV_DIR` | `<tmpdir>/fossantir-code-env` | session root |
| `FOSSANTIR_CODE_TIMEOUT_MS` | `60000` | per command, exit code 124 on timeout |
| `FOSSANTIR_CODE_SESSION_IDLE_MS` | `3600000` | idle sessions are deleted every 5 minutes |
| `FOSSANTIR_CODE_PYTHON` | `python3` | interpreter behind `python3-warmed-daemon` |

## client gating

the code tools are gated by feature flag `f9cfae0b-3be7-481d-8616-6a159a39a172`. the shell adds it to the `aip-analyst` page, so the Code group shows up in the Tools panel. the group starts disabled, and the user turns it on there.

## checked

with a fake Anthropic provider, AIP Analyst ran `code_execution_tool`. the client created a session, uploaded the runtime, executed the code, and showed `answer 45` in the card. the model then received the tool result. the unit tests are in `server/test/code-environment-executor.test.ts`.

`POST /v2/execute` stages `files: [{type: "fullFile", fullFile: {path, mediaType, content: {type: "binary", binary}}}]` before the command and returns the created and changed files in the same shape. dotfiles and anything past 100MB in total are left out.
