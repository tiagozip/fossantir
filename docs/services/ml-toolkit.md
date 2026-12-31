# ml-toolkit

files: `server/lib/ml/`, `server/services/ml-toolkit.ts` (prefix `/models/api/ml`), hooks in `server/services/models.ts`. tests: `server/test/ml-toolkit.test.ts`.

this adds python-backed models next to the typescript tabular learners in `model-training.ts`. every trained model version is read through one adapter interface, whatever made it.

## model adapter interface

`server/lib/ml/adapters.ts` defines `ModelAdapter` with `load`, `predict`, `schema` and `metadata`, the same four things a pltcorp model adapter exposes (load, run inference, declare the api, describe itself). `bindModel(version)` picks an adapter and returns `{adapterId, schema, metadata, predict}`.

- `builtin` wraps the typescript learners (`artifact` on the version).
- `python` wraps an `adapter` reference: a manifest plus an artifact transaction. `predict` runs `py/runner.py predict` through the executor.
- `registerAdapter` adds more.

`POST /models/api/models/{modelRid}/predict` goes through `bindModel`, so batch inference and live deployments (which call that route) serve python models unchanged. the body takes `rows`, optional `modelVersionRid`, `probabilities: false` and `maxNewTokens`. the response has `predictions` and, for classifiers, `probabilities` (a label to probability map per row).

## training spec

`POST /models/api/ml/train` (`?wait=true` waits, otherwise poll `GET /runs/{rid}`) takes `{modelRid?, name?, spec, data | datasetRid}`. `data` is `{columns, rows}`.

spec fields: `framework`, `task`, `estimator`, `params`, `target`, `features`, `textColumn`, `imageColumn`, `imageSize`, `imageMode`, `baseModel`, `messagesColumn`, `promptColumn`, `completionColumn`, `seed`, `validationFraction`, `gpu`, `packages`, `adapterSource`, `inputs`, `outputs`.

| framework | tasks |
| --- | --- |
| sklearn | tabular-regression, tabular-classification, text-classification (tf-idf), embeddings (lsa), image-classification (pixels) |
| xgboost, lightgbm | tabular-regression, tabular-classification |
| pytorch | tabular-regression, tabular-classification (mlp), image-classification (tiny cnn) |
| transformers | text-classification, embeddings, image-classification, llm-finetune (optional lora through peft) |
| custom | any, with a user `adapter.py` |

tabular preprocessing imputes, one-hot encodes strings and ignores unseen categories. metrics are `accuracy, f1_macro, precision_macro, recall_macro, log_loss` or `rmse, mae, r2`, computed on a held-out split (the whole set under 10 rows), then the model is refit on all rows.

a custom adapter is a python file with `predict(model, rows)` and optionally `train(data, params, out_dir)`, `load(directory)`, `api()` and `metadata()`. `POST /ml/adapters` registers one with uploaded files (`{files: {"adapter.py": "...", "w.bin": {base64}}, spec}`) without training. custom python runs arbitrary code, so it is off unless `FOSSANTIR_ML_CUSTOM_PYTHON=1`.

## repository adapters

`POST /models/api/ml/train` also accepts `repositorySource: {repositoryRid, ref?, path}` alongside a custom-framework spec. The source must name an existing `.py` file in a readable code repository. `ref` defaults to HEAD and resolves to a commit before training starts; the run persists `{repositoryRid, commitHash, path}`. Inline `adapterSource` and repository source are mutually exclusive. Later repository commits do not change an existing model version: its artifact contains the pinned adapter and trained weights. The existing custom-Python opt-in still applies. This is a local extension to the training endpoint, not a recovered client request shape; no matching captured body exists.

`server/test/model-adapters.test.ts` trains two revisions, checks stored provenance and artifacts, and executes both versions with different predictions.

## versions and artifacts

each version stores its files as a committed snapshot transaction in an artifact dataset (`<model> artifacts`). later versions of the same model add a transaction to the same dataset. files are served by `/foundry-data-proxy/api/dataproxy/datasets/{rid}/transactions/{txn}/{path}`. `GET /ml/versions/{rid}/artifact` lists them with urls, `/schema` and `/metadata` return the adapter views. `GET /models/{rid}/versions` shows `framework`, `adapter`, `schema` and `artifactRef` on each version. predictions materialize the artifact into a temp cache directory keyed by transaction rid.

## executor

`server/lib/ml/executor.ts` defines `MlExecutor.run(job)` where a job is python packages, runner arguments, a timeout, an abort signal and a `gpu` flag. the default `local-python` executor runs `uv run --with <pkgs> python py/runner.py`, two at a time (`FOSSANTIR_ML_CONCURRENCY`), and refuses `gpu` jobs. `setMlExecutor` swaps it, which is where the compute-providers interface plugs in. the workdir is a local path, so a remote provider has to ship the spec and artifact directory itself. a python prediction gets `FOSSANTIR_ML_PREDICT_TIMEOUT_MS` (default 900000) before its worker is retired, since a cold transformers worker on a loaded host can take minutes to load.

## remote and gpu training

`server/lib/ml/remote.ts` sends training through the compute providers in `server/lib/compute/`. a spec trains remotely when the training runner (admin setting) is not `local`, or when `spec.gpu` is true, in which case the first configured gpu provider, modal then beam, is used if the runner is local. the job ships the python files and `spec.json` as inline files, runs under `uv run --with <pkgs>` (or `pip install` when uv is missing), tars the `out` directory, and returns it as an output. with `FOSSANTIR_PUBLIC_URL` set the tar goes back through a signed upload url instead of inline base64. the unpacked files are stored as the artifact exactly like local runs, and the run records `runner` and `computeJobId`. a remote failure carries the job error and log tail. the remote command reuses the sandbox torch when it is importable, because installing a newer torch into the venv breaks the sandbox torchvision that transformers imports. pytorch and transformers training run on `cuda` when it exists, weights are saved on cpu, and the manifest records `device`, shown in `/versions/{rid}/metadata`. the local executor still refuses `gpu` jobs.

GPU requests using the PyTorch or transformers trainers run locally when `FOSSANTIR_ML_GPU_PYTHON` points at a CUDA or ROCm PyTorch interpreter (on AMD `gfx1036`, set `HSA_OVERRIDE_GFX_VERSION=10.3.0` and `AMD_SERIALIZE_KERNEL=3`), record `device`, `gpuDevice` and `gpuRuntime` in version metadata, and fail explicitly if `torch.cuda.is_available()` is false on the assigned worker rather than silently training on CPU. `server/test/gpu-training.test.ts` covers both real GPU training with prediction serving and the CPU-only rejection guard.

## predict workers

`server/lib/ml/workers.ts` keeps one persistent `runner.py serve` process per model version, keyed by the artifact transaction, so predictions do not start uv each call. the python side loads the model once through `cached`. requests to one worker are serialized, a failed worker is retried once on a fresh process, and workers are retired on idle (`FOSSANTIR_ML_WORKER_IDLE_MS`, default 120000), when more than `FOSSANTIR_ML_WORKERS` (default 4) exist, which evicts the least recently used, or when the resident memory passes `FOSSANTIR_ML_WORKER_MEMORY_MB` (default 4096), polled every second. `FOSSANTIR_ML_WORKER_START_MS` bounds startup. workers are used only with the local executor.

## remote prediction

a spec with `servingGpu: true` (a studio `customConfig` key too) stores that flag in the manifest, and every prediction for the version then runs on a compute provider through `server/lib/ml/predict-remote.ts`: the model files, rows and options are shipped (or staged behind signed urls above `FOSSANTIR_COMPUTE_INLINE_BYTES`, which needs `FOSSANTIR_PUBLIC_URL`), `runner.py predict` writes `result.json`, and it comes back as a job output. the provider is the training runner if it is remote, otherwise the first configured of modal and beam. this is a cold start per call, so it suits big batches. no test covers it end to end.

## studio

`GET /studio/trainers` now also lists the real client trainer ids (`ri.models..trainer.autogluon_tabular_regression`, `autogluon_tabular_classification`, `autogluon_timeseries`, with the config schema read from the model studio bundle: `eval_metric`, `presets`, `refit_full`, plus `input_df` and `test_df` input specs) and sixteen python trainers (`sklearn-*`, `xgboost-*`, `lightgbm-*`, `pytorch-*`, `hf-*`). the autogluon ids run the typescript learners. python trainers read `workerConfig.inputs.<alias>.dataset` the same way: `target_column`, `feature_columns`, `text_column`, `image_column`, `messages`, `prompt_column`, `completion_column`, and `customConfig` keys `estimator`, `params`, `baseModel`, `seed`, `validationFraction`, `imageSize`. `resources.gpu` on a config makes the run fail on the local executor with a clear reason. the model studio screen itself is still blocked by missing chunks, so this is covered by api tests only.

## llm fine-tune spec

`POST /ml/finetune-specs/validate` checks a spec and reports `requiresGpu` for anything but the tiny test models. the transformers trainer runs a plain torch loop, which is fine for tiny models on the Mac and meant for a gpu provider otherwise.

## tests

`bun test server/test/ml-toolkit.test.ts` runs sklearn, xgboost, lightgbm, custom adapters, studio and spec validation, each through `uv`. `FOSSANTIR_ML_HEAVY=1` adds pytorch and transformers cases. the same file covers the pooled workers and remote prediction. all 16 pass with the heavy cases.
