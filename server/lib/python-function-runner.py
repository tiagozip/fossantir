import asyncio
import contextlib
import inspect
import io
import json
import resource
import sys
import time
import traceback

request = json.load(sys.stdin)
limit = request["memoryLimitMb"] * 1024 * 1024
resource.setrlimit(resource.RLIMIT_AS, (limit, limit))
resource.setrlimit(resource.RLIMIT_NOFILE, (64, 64))
resource.setrlimit(resource.RLIMIT_NPROC, (32, 32))
resource.setrlimit(resource.RLIMIT_FSIZE, (1024 * 1024, 1024 * 1024))
logs = []


class LogWriter(io.TextIOBase):
    def write(self, text):
        if text.strip() and len(logs) < 500:
            logs.append({"level": "info", "message": text[:4000], "time": int(time.time() * 1000)})
        return len(text)


sys.stderr.write("\0started\n")
sys.stderr.flush()
try:
    code = compile(request["source"], "function.py", "exec")
    scope = {"__name__": "published_function"}
    with contextlib.redirect_stdout(LogWriter()), contextlib.redirect_stderr(LogWriter()):
        exec(code, scope)
        entry = request.get("entry")
        if not entry:
            candidates = [name for name, value in scope.items() if inspect.isfunction(value) and value.__module__ == "published_function"]
            if len(candidates) != 1:
                raise ValueError("name the function entry point")
            entry = candidates[0]
        function = scope.get(entry)
        if not callable(function):
            raise ValueError("entry is not a function: " + entry)
        value = function(*request["arguments"])
        if inspect.isawaitable(value):
            value = asyncio.run(value)
    json.dumps(value, allow_nan=False)
    result = {"ok": True, "value": value}
except BaseException as error:
    kind = "compile" if isinstance(error, SyntaxError) else "memoryLimit" if isinstance(error, MemoryError) else "runtime"
    result = {"ok": False, "error": {"type": kind, "message": str(error), "name": type(error).__name__, "stacktrace": traceback.format_exc()}}
result["logs"] = logs
print(json.dumps(result, allow_nan=False))
