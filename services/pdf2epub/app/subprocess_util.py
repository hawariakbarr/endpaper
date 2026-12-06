from __future__ import annotations

import os
import subprocess
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class SubprocessResult:
    returncode: int
    stdout: str
    stderr: str


class SubprocessTimeoutError(RuntimeError):
    def __init__(self, cmd: list[str], timeout_sec: float, stderr: str = "") -> None:
        super().__init__(f"Command timed out after {timeout_sec}s: {' '.join(cmd)}")
        self.cmd = cmd
        self.timeout_sec = timeout_sec
        self.stderr = stderr


def run_with_timeout(
    cmd: list[str],
    *,
    timeout_sec: float,
    cwd: Path | None = None,
    env: dict[str, str] | None = None,
) -> SubprocessResult:
    merged_env = os.environ.copy()
    if env:
        merged_env.update(env)

    try:
        completed = subprocess.run(
            cmd,
            cwd=str(cwd) if cwd else None,
            env=merged_env,
            capture_output=True,
            text=True,
            timeout=timeout_sec,
            check=False,
        )
    except subprocess.TimeoutExpired as exc:
        stderr = (
            exc.stderr.decode("utf-8", errors="replace")
            if isinstance(exc.stderr, bytes)
            else (exc.stderr or "")
        )
        raise SubprocessTimeoutError(cmd, timeout_sec, stderr=stderr) from exc

    return SubprocessResult(
        returncode=completed.returncode,
        stdout=completed.stdout,
        stderr=completed.stderr,
    )
