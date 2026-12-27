import os
import shutil
import signal
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def _free_listening_port(port: int) -> None:
    """Stop any leftover process listening on `port` from an earlier session."""
    pids: set[int] = set()
    try:
        if os.name == "nt":
            res = subprocess.run(
                ["netstat", "-ano"],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="ignore",
            )
            for line in (res.stdout or "").splitlines():
                parts = line.split()
                if len(parts) >= 5 and parts[0].upper().startswith("TCP") and parts[3].upper() == "LISTENING":
                    local_addr = parts[1]
                    if local_addr.endswith(f":{port}") and parts[4].isdigit():
                        pid = int(parts[4])
                        if pid > 0 and pid != os.getpid():
                            pids.add(pid)
        else:
            res = subprocess.run(
                ["lsof", "-ti", f"tcp:{port}"],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="ignore",
            )
            for tok in (res.stdout or "").split():
                if tok.isdigit() and int(tok) != os.getpid():
                    pids.add(int(tok))
    except Exception:
        return

    if not pids:
        return

    for pid in pids:
        print(
            f"[Affiliate Video Studio] Closing previous instance holding port {port} (PID {pid})...",
            flush=True,
        )
        try:
            if os.name == "nt":
                subprocess.run(["taskkill", "/PID", str(pid), "/T", "/F"], capture_output=True)
            else:
                os.kill(pid, signal.SIGTERM)
        except Exception:
            pass
    time.sleep(0.8)


def main():
    _free_listening_port(8000)
    _free_listening_port(3000)

    venv_candidates = [
        ROOT / ".venv" / "Scripts" / "python.exe",
        ROOT / ".venv" / "bin" / "python3",
        ROOT / ".venv" / "bin" / "python",
    ]
    venv_python = next((p for p in venv_candidates if p.exists()), None)
    py_exe = str(venv_python) if venv_python else sys.executable

    popen_kwargs = {"start_new_session": True} if os.name != "nt" else {}

    print("[Affiliate Video Studio] Starting FastAPI Backend on http://127.0.0.1:8000 ...")
    backend_proc = subprocess.Popen(
        [
            py_exe,
            "-m",
            "uvicorn",
            "backend.main:app",
            "--host",
            "127.0.0.1",
            "--port",
            "8000",
            "--reload",
            "--reload-dir",
            "backend",
        ],
        cwd=str(ROOT),
        **popen_kwargs,
    )

    # Clear stale production .next build cache so next dev never serves 404 CSS/JS chunks
    next_dir = ROOT / "frontend" / ".next"
    if (next_dir / "BUILD_ID").exists():
        print("[Affiliate Video Studio] Clearing stale production .next cache before starting dev server...")
        shutil.rmtree(next_dir, ignore_errors=True)

    npm_cmd = "npm.cmd" if os.name == "nt" else "npm"
    print("[Affiliate Video Studio] Starting Next.js Frontend on http://localhost:3000 ...")
    frontend_proc = subprocess.Popen(
        [npm_cmd, "run", "dev"],
        cwd=str(ROOT / "frontend"),
        **popen_kwargs,
    )

    procs = [backend_proc, frontend_proc]

    def shutdown(signum=None, frame=None):
        print("\n[Affiliate Video Studio] Shutting down services...")
        for p in procs:
            if p.poll() is None:
                if os.name == "nt":
                    subprocess.run(
                        ["taskkill", "/PID", str(p.pid), "/T", "/F"],
                        capture_output=True,
                    )
                else:
                    try:
                        os.killpg(os.getpgid(p.pid), signal.SIGTERM)
                    except Exception:
                        p.terminate()
        sys.exit(0)

    signal.signal(signal.SIGINT, shutdown)
    signal.signal(signal.SIGTERM, shutdown)
    if hasattr(signal, "SIGHUP"):
        signal.signal(signal.SIGHUP, shutdown)

    try:
        while True:
            if backend_proc.poll() is not None:
                print(f"[Backend] exited with code {backend_proc.returncode}")
                shutdown()
            if frontend_proc.poll() is not None:
                print(f"[Frontend] exited with code {frontend_proc.returncode}")
                shutdown()
            time.sleep(1)
    except KeyboardInterrupt:
        shutdown()


if __name__ == "__main__":
    main()
