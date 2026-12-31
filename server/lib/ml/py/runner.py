import os
import sys
import traceback

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import mlcommon
from mlcommon import MlError, jsonable, read_json, write_json


def family(framework, task):
    if framework == "custom":
        import customfamily

        return customfamily
    if framework in ("sklearn", "xgboost", "lightgbm"):
        import skfamily

        return skfamily
    if framework == "pytorch":
        import torchfamily

        return torchfamily
    if framework == "transformers":
        import hffamily

        return hffamily
    raise MlError(f"unknown framework {framework}")


def run_train(spec_path):
    spec = read_json(spec_path)
    out_dir = spec["outDir"]
    os.makedirs(out_dir, exist_ok=True)
    module = family(spec["framework"], spec["task"])
    if spec.get("gpu") and spec["framework"] in ("pytorch", "transformers"):
        import torch

        if not torch.cuda.is_available():
            raise MlError("GPU training was requested but no CUDA or ROCm device is available to PyTorch")
    mlcommon.HISTORY.clear()
    manifest = module.train(spec, out_dir)
    if spec.get("gpu") and spec["framework"] in ("pytorch", "transformers"):
        manifest.setdefault("extra", {})["gpuDevice"] = torch.cuda.get_device_name(0)
        manifest["extra"]["gpuRuntime"] = f"hip {torch.version.hip}" if getattr(torch.version, "hip", None) else f"cuda {torch.version.cuda}"
    if mlcommon.HISTORY:
        manifest["history"] = list(mlcommon.HISTORY)
    manifest["files"] = sorted(
        os.path.relpath(os.path.join(root, name), out_dir)
        for root, _, names in os.walk(out_dir)
        for name in names
        if name != "manifest.json"
    )
    write_json(os.path.join(out_dir, "manifest.json"), manifest)
    return manifest


def run_predict(directory, rows_path, options_path):
    manifest = read_json(os.path.join(directory, "manifest.json"))
    rows = read_json(rows_path)
    options = read_json(options_path) if options_path else {}
    module = family(manifest["framework"], manifest["task"])
    return module.predict(manifest, directory, rows, options)


def run_serve(directory):
    import json

    manifest = read_json(os.path.join(directory, "manifest.json"))
    module = family(manifest["framework"], manifest["task"])
    sys.stdout.write("@@ready@@\n")
    sys.stdout.flush()
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            request = json.loads(line)
            result = module.predict(manifest, directory, request["rows"], request.get("options") or {})
            reply = "@@result@@" + json.dumps(jsonable(result))
        except MlError as error:
            reply = "@@error@@" + json.dumps(str(error))
        except Exception as error:
            reply = "@@error@@" + json.dumps(f"{type(error).__name__}: {error}")
        sys.stdout.write(reply + "\n")
        sys.stdout.flush()


def main(argv):
    mode = argv[1]
    if mode == "serve":
        run_serve(argv[2])
        return
    if mode == "train":
        result = run_train(argv[2])
    elif mode == "predict":
        result = run_predict(argv[2], argv[3], argv[4] if len(argv) > 4 else None)
        if len(argv) > 5:
            write_json(argv[5], result)
    else:
        raise MlError(f"unknown mode {mode}")
    sys.stdout.write("\n@@result@@" + __import__("json").dumps(jsonable(result)) + "\n")


if __name__ == "__main__":
    try:
        main(sys.argv)
    except MlError as error:
        sys.stderr.write(f"@@error@@{error}\n")
        sys.exit(2)
    except Exception as error:
        traceback.print_exc()
        sys.stderr.write(f"@@error@@{type(error).__name__}: {error}\n")
        sys.exit(1)
