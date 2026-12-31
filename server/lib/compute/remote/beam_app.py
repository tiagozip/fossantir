import json
import os
import tempfile

from beam import Image, Output, Volume, endpoint, task_queue

import runner
import serve

python_image = Image(python_version="python3.12", python_packages=["uv"])
venvs = Volume(name="fossantir-venvs", mount_path="./venvs")
models = Volume(name="fossantir-models", mount_path="./models")
node_image = Image(python_version="python3.12").add_commands(["apt-get update", "apt-get install -y nodejs"])


def execute(job):
    os.environ["FOSSANTIR_VENV_CACHE"] = os.path.abspath("./venvs")
    with tempfile.TemporaryDirectory() as root:
        result = runner.execute(job, root)
    path = os.path.join(tempfile.gettempdir(), "result.json")
    with open(path, "w") as handle:
        json.dump(result, handle)
    Output(path=path).save()
    return result


@task_queue(name="fossantir-python", cpu=1, memory="2Gi", image=python_image, volumes=[venvs], timeout=86400, retries=0)
def run_python(**job):
    return execute(job)


@task_queue(name="fossantir-node", cpu=1, memory="2Gi", image=node_image, volumes=[venvs], timeout=86400, retries=0)
def run_node(**job):
    return execute(job)


@task_queue(name="fossantir-gpu", cpu=4, memory="16Gi", gpu="A10G", image=python_image, volumes=[venvs], timeout=86400, retries=0)
def run_gpu(**job):
    return execute(job)


@endpoint(name="fossantir-serve", cpu=1, memory="1Gi", image=node_image, volumes=[models], keep_warm_seconds=300)
def serve_model(**payload):
    try:
        return serve.handle(os.path.abspath("./models"), payload)
    except LookupError as error:
        return {"error": str(error)}
