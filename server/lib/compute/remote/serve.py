import hashlib
import json
import os
import subprocess


def folder(store, version_rid):
    return os.path.join(store, hashlib.sha256(version_rid.encode()).hexdigest()[:32])


def register(store, version_rid, model, bundle):
    target = folder(store, version_rid)
    os.makedirs(target, exist_ok=True)
    with open(os.path.join(target, "model.json"), "w") as handle:
        json.dump(model, handle)
    with open(os.path.join(target, "serve.mjs"), "w") as handle:
        handle.write(bundle)
    return {"modelVersionRid": version_rid}


def predict(store, version_rid, rows):
    target = folder(store, version_rid)
    if not os.path.exists(os.path.join(target, "model.json")):
        raise LookupError(f"model version {version_rid} is not registered on this endpoint")
    proc = subprocess.run(
        ["node", os.path.join(target, "serve.mjs"), os.path.join(target, "model.json")],
        input=json.dumps({"rows": rows}),
        capture_output=True,
        text=True,
        timeout=120,
    )
    if proc.returncode != 0:
        raise RuntimeError(proc.stderr[-2000:])
    return json.loads(proc.stdout)


def handle(store, payload):
    if payload.get("register"):
        item = payload["register"]
        return register(store, item["modelVersionRid"], item["model"], item["bundle"])
    return predict(store, payload["modelVersionRid"], payload.get("rows") or [])


if __name__ == "__main__":
    import sys

    print(json.dumps(handle(sys.argv[1], json.load(sys.stdin))))
