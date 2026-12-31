import importlib.util
import os

from mlcommon import MlError, cached


def load_adapter(directory):
    path = os.path.join(directory, "adapter.py")
    if not os.path.exists(path):
        raise MlError("the model artifact has no adapter.py")
    spec = importlib.util.spec_from_file_location("model_adapter", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    if not hasattr(module, "predict"):
        raise MlError("adapter.py must define predict(model, rows)")
    return module


def train(spec, out_dir):
    source = spec.get("adapterSource")
    if not source:
        raise MlError("a custom model needs adapterSource")
    with open(os.path.join(out_dir, "adapter.py"), "w") as handle:
        handle.write(source)
    module = load_adapter(out_dir)
    metrics = {}
    if hasattr(module, "train"):
        returned = module.train(spec["data"], spec.get("params") or {}, out_dir)
        if isinstance(returned, dict):
            metrics = {k: float(v) for k, v in returned.items() if isinstance(v, (int, float))}
    api = module.api() if hasattr(module, "api") else {}
    extra = module.metadata() if hasattr(module, "metadata") else {}
    return {
        "framework": "custom",
        "task": spec["task"],
        "estimator": spec.get("estimator") or "adapter",
        "params": spec.get("params") or {},
        "target": spec.get("target"),
        "features": [
            {"name": item["name"], "type": item.get("type", "any")}
            for item in api.get("inputs", spec.get("inputs", []))
        ],
        "labels": None,
        "trainedRows": len(spec["data"]["rows"]),
        "metrics": metrics,
        "libraries": {},
        "schema": {
            "inputs": api.get("inputs", spec.get("inputs", [])),
            "outputs": api.get("outputs", spec.get("outputs", [{"name": "prediction", "type": "any"}])),
        },
        "extra": extra,
        "entrypoint": "customfamily",
    }


def predict(manifest, directory, rows, options):
    def load():
        loaded = load_adapter(directory)
        return loaded, (loaded.load(directory) if hasattr(loaded, "load") else None)

    module, model = cached(("custom", directory), load)
    result = module.predict(model, rows)
    if isinstance(result, dict) and "predictions" in result:
        return result
    return {"predictions": list(result)}
