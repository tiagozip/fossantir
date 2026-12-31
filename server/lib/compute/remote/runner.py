import base64
import hashlib
import json
import os
import shutil
import subprocess
import sys
import time
import urllib.request

LOG_LIMIT = 20000


def download(url, path):
    with urllib.request.urlopen(urllib.request.Request(url), timeout=600) as response:
        with open(path, "wb") as handle:
            shutil.copyfileobj(response, handle, 1024 * 1024)


def upload(url, path):
    size = os.path.getsize(path)
    with open(path, "rb") as handle:
        request = urllib.request.Request(
            url, data=handle, method="PUT", headers={"Content-Length": str(size)}
        )
        with urllib.request.urlopen(request, timeout=3600) as response:
            response.read()
    return size


def environment(requirements, notes):
    if not requirements:
        return None
    wanted = sorted(set(line.strip() for line in requirements if line.strip()))
    digest = hashlib.sha256(json.dumps([sys.version, wanted]).encode()).hexdigest()[:16]
    cache = os.environ.get("FOSSANTIR_VENV_CACHE") or os.path.join("/tmp", "fossantir-venvs")
    target = os.path.join(cache, digest)
    if os.path.exists(os.path.join(target, ".ready")):
        notes.append(f"fossantir: reused environment {digest}")
        return target
    os.makedirs(cache, exist_ok=True)
    building = f"{target}.build-{os.getpid()}"
    shutil.rmtree(building, ignore_errors=True)
    uv = shutil.which("uv")
    if uv:
        steps = [
            [uv, "venv", "--quiet", "--system-site-packages", "--python", sys.executable, building],
            [uv, "pip", "install", "--quiet", "--python", os.path.join(building, "bin", "python"), *wanted],
        ]
    else:
        steps = [
            [sys.executable, "-m", "venv", "--system-site-packages", building],
            [os.path.join(building, "bin", "python"), "-m", "pip", "install", "--quiet", "--disable-pip-version-check", *wanted],
        ]
    for step in steps:
        proc = subprocess.run(step, capture_output=True, text=True)
        if proc.returncode != 0:
            shutil.rmtree(building, ignore_errors=True)
            raise RuntimeError(f"installing {' '.join(wanted)} failed: {(proc.stderr or proc.stdout)[-3000:]}")
    try:
        os.rename(building, target)
    except OSError:
        shutil.rmtree(building, ignore_errors=True)
        if not os.path.exists(os.path.join(target, ".ready")):
            raise
        notes.append(f"fossantir: reused environment {digest}")
        return target
    open(os.path.join(target, ".ready"), "w").close()
    notes.append(f"fossantir: built environment {digest} with {' '.join(wanted)}")
    return target


def place(root, relative):
    path = os.path.normpath(os.path.join(root, relative))
    if not path.startswith(os.path.abspath(root) + os.sep):
        raise ValueError(f"path {relative} leaves the job directory")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    return path


def execute(job, root):
    root = os.path.abspath(root)
    os.makedirs(root, exist_ok=True)
    started = time.time()
    for relative, encoded in (job.get("files") or {}).items():
        with open(place(root, relative), "wb") as handle:
            handle.write(base64.b64decode(encoded))
    for relative, source in (job.get("copies") or {}).items():
        shutil.copyfile(source, place(root, relative))
    for item in job.get("inputs") or []:
        download(item["url"], place(root, item["path"]))
    env = {**os.environ, **(job.get("env") or {})}
    timeout = job.get("timeoutS") or 3600
    notes = []
    command = list(job["command"])
    try:
        venv = environment(job.get("requirements") or [], notes)
    except RuntimeError as error:
        return {
            "exitCode": -1,
            "error": str(error),
            "stdout": "",
            "stderr": str(error)[-LOG_LIMIT:],
            "outputs": {},
            "seconds": time.time() - started,
        }
    if venv:
        bin_dir = os.path.join(venv, "bin")
        env["PATH"] = bin_dir + os.pathsep + env.get("PATH", "")
        env["VIRTUAL_ENV"] = venv
        if os.path.basename(command[0]).startswith("python"):
            command[0] = os.path.join(bin_dir, "python")
    try:
        proc = subprocess.run(
            command,
            cwd=root,
            env=env,
            capture_output=True,
            timeout=timeout,
        )
        code = proc.returncode
        stdout = proc.stdout.decode("utf8", "replace")
        stderr = proc.stderr.decode("utf8", "replace")
        error = None if code == 0 else f"exit code {code}"
    except subprocess.TimeoutExpired as expired:
        code = -1
        stdout = (expired.stdout or b"").decode("utf8", "replace")
        stderr = (expired.stderr or b"").decode("utf8", "replace")
        error = f"timed out after {timeout} s"
    outputs = {}
    for item in job.get("outputs") or []:
        path = place(root, item["path"])
        if not os.path.exists(path):
            continue
        if item.get("url"):
            outputs[item["path"]] = {"uploaded": True, "size": upload(item["url"], path)}
            continue
        with open(path, "rb") as handle:
            outputs[item["path"]] = {"base64": base64.b64encode(handle.read()).decode()}
    prefix = "".join(f"{note}\n" for note in notes)
    return {
        "exitCode": code,
        "error": error,
        "stdout": (prefix + stdout)[-LOG_LIMIT:],
        "stderr": stderr[-LOG_LIMIT:],
        "outputs": outputs,
        "seconds": time.time() - started,
    }


def main():
    spec_path = sys.argv[1] if len(sys.argv) > 1 else "job.json"
    with open(spec_path) as handle:
        job = json.load(handle)
    root = os.path.join(os.path.dirname(os.path.abspath(spec_path)), "work")
    result = execute(job, root)
    with open(os.path.join(os.path.dirname(os.path.abspath(spec_path)), "result.json"), "w") as handle:
        json.dump(result, handle)
    print("fossantir-result " + json.dumps({"exitCode": result["exitCode"], "error": result["error"]}))


if __name__ == "__main__":
    main()
