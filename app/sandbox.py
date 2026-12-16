import os
import io
import tarfile
import docker
from docker.errors import ImageNotFound, APIError

RUNNER_IMAGE = os.getenv("RUNNER_IMAGE", "judge-runner:latest")
DEFAULT_TIMEOUT = float(os.getenv("EXEC_TIMEOUT_SEC", "2"))
DEFAULT_MEM_MB = int(os.getenv("EXEC_MEMORY_MB", "128"))
DEFAULT_OUT_LIMIT = int(os.getenv("EXEC_OUTPUT_LIMIT_BYTES", "65536"))

def _build_tar(files: dict) -> bytes:
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w") as tar:
        for name, content in files.items():
            data = content.encode("utf-8") if isinstance(content, str) else content
            info = tarfile.TarInfo(name=name)
            info.size = len(data)
            info.uid = 1000
            info.gid = 1000
            info.mode = 0o644
            tar.addfile(info, io.BytesIO(data))
    buf.seek(0)
    return buf.read()

def run_in_sandbox(
    language: str,
    code: str,
    stdin_data: str,
    timeout_sec: float = DEFAULT_TIMEOUT,
    memory_mb: int = DEFAULT_MEM_MB,
    output_limit: int = DEFAULT_OUT_LIMIT,
) -> dict:
    lang = language.lower().strip()
    if lang == "python":
        src_name = "main.py"
        cmd = ["sh", "-c", "python3 /tmp/work/main.py < /tmp/work/input.txt"]
    elif lang in ("cpp", "c++"):
        src_name = "main.cpp"
        cmd = [
            "sh",
            "-c",
            "g++ -O2 /tmp/work/main.cpp -o /tmp/work/a.out 2> /tmp/work/compile_err.txt || { cat /tmp/work/compile_err.txt >&2; exit 99; }; /tmp/work/a.out < /tmp/work/input.txt",
        ]
    elif lang in ("js", "javascript", "node"):
        src_name = "main.js"
        cmd = ["sh", "-c", "node /tmp/work/main.js < /tmp/work/input.txt"]
    else:
        return {"verdict": "Internal Error", "stdout": "", "stderr": "Unsupported language"}

    try:
        client = docker.from_env()
    except Exception as exc:
        return {"verdict": "Internal Error", "stdout": "", "stderr": str(exc)}

    container = None
    try:
        container = client.containers.create(
            image=RUNNER_IMAGE,
            command=cmd,
            user="sandbox",
            network_mode="none",
            read_only=True,
            tmpfs={"/tmp": "rw,exec,nosuid,size=32m"},
            mem_limit=f"{memory_mb}m",
            memswap_limit=f"{memory_mb}m",
            pids_limit=32,
            nano_cpus=1000000000,
            security_opt=["no-new-privileges"],
            cap_drop=["ALL"],
            working_dir="/tmp/work",
        )
        tar_bytes = _build_tar({"work/" + src_name: code, "work/input.txt": stdin_data or ""})
        container.put_archive("/tmp", tar_bytes)
        container.start()

        wait_limit = timeout_sec + 2.0 if lang in ("cpp", "c++") else timeout_sec
        try:
            result = container.wait(timeout=wait_limit)
        except Exception:
            try:
                container.kill()
            except Exception:
                pass
            return {"verdict": "Time Limit Exceeded", "stdout": "", "stderr": "Execution timed out"}

        container.reload()
        state = container.attrs.get("State", {})
        if state.get("OOMKilled"):
            return {"verdict": "Memory Limit Exceeded", "stdout": "", "stderr": "Memory limit exceeded"}

        exit_code = result.get("StatusCode", 1)
        raw_stdout = container.logs(stdout=True, stderr=False).decode("utf-8", errors="replace")
        raw_stderr = container.logs(stdout=False, stderr=True).decode("utf-8", errors="replace")

        if len(raw_stdout.encode("utf-8")) > output_limit or len(raw_stderr.encode("utf-8")) > output_limit:
            return {
                "verdict": "Output Limit Exceeded",
                "stdout": raw_stdout[:256],
                "stderr": "Output size exceeded limit",
            }

        if exit_code == 99:
            return {
                "verdict": "Compilation Error",
                "stdout": "",
                "stderr": raw_stderr or "Compilation failed",
            }

        if exit_code == 137:
            return {"verdict": "Memory Limit Exceeded", "stdout": "", "stderr": raw_stderr[:500]}

        if exit_code != 0:
            if "MemoryError" in raw_stderr or "bad_alloc" in raw_stderr or "JavaScript heap out of memory" in raw_stderr:
                return {"verdict": "Memory Limit Exceeded", "stdout": "", "stderr": raw_stderr[:500]}
            return {
                "verdict": "Runtime Error",
                "stdout": raw_stdout[:500],
                "stderr": raw_stderr[:500],
            }

        return {"verdict": "OK", "stdout": raw_stdout, "stderr": raw_stderr}
    except (ImageNotFound, APIError) as exc:
        return {"verdict": "Internal Error", "stdout": "", "stderr": str(exc)}
    except Exception as exc:
        return {"verdict": "Internal Error", "stdout": "", "stderr": str(exc)}
    finally:
        if container is not None:
            try:
                container.remove(force=True)
            except Exception:
                pass