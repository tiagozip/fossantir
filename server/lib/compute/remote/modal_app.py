import os
import tempfile

import modal
from fastapi import FastAPI
from fastapi.responses import JSONResponse

here = os.path.dirname(os.path.abspath(__file__))
python_image = modal.Image.debian_slim(python_version="3.12").pip_install("fastapi[standard]", "uv").add_local_file(
    os.path.join(here, "runner.py"), "/opt/fossantir/runner.py"
)
node_image = (
    modal.Image.debian_slim(python_version="3.12")
    .apt_install("nodejs")
    .pip_install("fastapi[standard]")
    .add_local_file(os.path.join(here, "runner.py"), "/opt/fossantir/runner.py")
    .add_local_file(os.path.join(here, "serve.py"), "/opt/fossantir/serve.py")
)
app = modal.App("fossantir-compute")
venvs = modal.Volume.from_name("fossantir-venvs", create_if_missing=True)
models = modal.Volume.from_name("fossantir-models", create_if_missing=True)
web = FastAPI()


def execute(job):
    import sys

    sys.path.insert(0, "/opt/fossantir")
    import runner

    os.environ["FOSSANTIR_VENV_CACHE"] = "/cache/venvs"
    venvs.reload()
    with tempfile.TemporaryDirectory() as root:
        result = runner.execute(job, root)
    if job.get("requirements"):
        venvs.commit()
    return result


@app.function(image=python_image, timeout=86400, volumes={"/cache": venvs})
def run_python(job):
    return execute(job)


@app.function(image=node_image, timeout=86400, volumes={"/cache": venvs})
def run_node(job):
    return execute(job)


def options(job):
    resources = job.get("resources") or {}
    gpu = resources.get("gpu")
    picked = {
        "cpu": float(resources.get("cpu") or 1),
        "memory": int(resources.get("memoryMb") or 2048),
        "timeout": int(job.get("timeoutS") or 3600),
    }
    if gpu:
        picked["gpu"] = gpu["type"] if gpu.get("count", 1) == 1 else f"{gpu['type']}:{gpu['count']}"
    return picked


@web.post("/jobs")
async def submit(job: dict):
    function = run_node if job.get("runtime") == "node" else run_python
    call = await function.with_options(**options(job)).spawn.aio(job)
    return {"id": call.object_id}


@web.get("/jobs/{call_id}")
async def status(call_id: str):
    call = modal.FunctionCall.from_id(call_id)
    try:
        result = await call.get.aio(timeout=0)
    except TimeoutError:
        return JSONResponse({"state": "RUNNING"}, status_code=202)
    except modal.exception.InputCancellation:
        return {"state": "CANCELLED"}
    except Exception as error:
        return {"state": "FAILED", "error": str(error)}
    return {"state": "SUCCEEDED" if result["exitCode"] == 0 else "FAILED", "result": result}


@web.post("/jobs/{call_id}/cancel")
async def cancel(call_id: str):
    await modal.FunctionCall.from_id(call_id).cancel.aio(terminate_containers=True)
    return {}


def serving():
    import sys

    sys.path.insert(0, "/opt/fossantir")
    import serve

    return serve


@web.put("/models/{version_rid}")
async def register(version_rid: str, body: dict):
    result = serving().register("/models", version_rid, body["model"], body["bundle"])
    models.commit()
    return result


@web.post("/predict")
async def predict(body: dict):
    models.reload()
    try:
        return serving().predict("/models", body["modelVersionRid"], body.get("rows") or [])
    except LookupError as error:
        return JSONResponse({"error": str(error)}, status_code=404)


@app.function(image=node_image, volumes={"/models": models}, scaledown_window=300)
@modal.asgi_app(requires_proxy_auth=True)
def api():
    return web
