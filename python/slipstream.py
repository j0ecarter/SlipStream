"""Python interface to Slipstream's native JavaScript flight model.

One instance owns one Node process. Use a with block, or call close() yourself.
The standard library is sufficient. Inputs can also be NumPy arrays.
"""

from __future__ import annotations

import json
import math
import subprocess
from pathlib import Path
from typing import Iterable, Optional

CONTROLS = ("pitch", "roll", "yaw", "climb")
_BRIDGE = Path(__file__).with_name("bridge.mjs").resolve()


class FlightEnv:
    """Deterministic flight episodes with a Gymnasium-style interface.

    Each ordinary step holds an action for `repeat` physics ticks. The expert
    always recomputes its command on every physics tick. Wind is in m/s.
    Episodes terminate on a finish or crash and truncate at max_seconds.
    """

    def __init__(self, track: str = "alpine", *, wind: float = 0.0,
                 seed: int = 42, laps: int = 1, repeat: int = 4,
                 max_seconds: float = 120.0, policy: Optional[dict] = None):
        self._settings = {
            "track": track, "wind": wind, "laps": laps, "seed": seed,
            "actionRepeat": repeat, "maxSeconds": max_seconds,
        }
        if policy is not None:
            self._settings["policy"] = dict(policy)
        self._process: Optional[subprocess.Popen] = None
        self._closed = False
        self._active = False

    def __enter__(self) -> FlightEnv:
        if self._closed:
            raise RuntimeError("This environment is closed")
        return self

    def __exit__(self, *_):
        self.close()

    def _request(self, op, **params):
        if self._closed:
            raise RuntimeError("This environment is closed")
        if op != "reset" and not self._active:
            raise RuntimeError("Call reset() before taking another step")

        request = json.dumps({"op": op, **params}, allow_nan=False)
        if self._process is None:
            try:
                self._process = subprocess.Popen(
                    ["node", str(_BRIDGE)], stdin=subprocess.PIPE,
                    stdout=subprocess.PIPE, text=True, encoding="utf-8", bufsize=1,
                )
            except FileNotFoundError as exc:
                raise RuntimeError("Install Node.js 20+ and add node to PATH") from exc

        proc = self._process
        try:
            proc.stdin.write(request + "\n")
            proc.stdin.flush()
            line = proc.stdout.readline()
        except (BrokenPipeError, OSError):
            line = ""
        if not line:
            self.close()
            raise RuntimeError(
                "Flight engine stopped. Check Node.js 20+, run npm install in the "
                "Slipstream project directory and see the error printed by Node."
            )
        reply = json.loads(line)
        if "error" in reply:
            raise ValueError(reply["error"])
        return reply["result"]

    def reset(self, *, seed: Optional[int] = None) -> tuple[dict, dict]:
        """Return (observation, info). An explicit seed overrides this run only."""
        options = self._settings.copy()
        if seed is not None:
            options["seed"] = seed
        self._active = False
        data = self._request("reset", **options)
        self._active = True
        return data["observation"], data["info"]

    def expert_action(self) -> list[float]:
        """Return the current expert command without advancing physics."""
        return self._request("expert")

    def _advance(self, op, **params):
        data = self._request(op, **params)
        self._active = not (data["terminated"] or data["truncated"])
        return (data["observation"], data["reward"], data["terminated"],
                data["truncated"], data["info"])

    def step(self, action: Iterable[float]) -> tuple[dict, float, bool, bool, dict]:
        """Hold [pitch, roll, yaw, climb], each in [-1, 1], for one decision."""
        command = [float(v) for v in action]
        if len(command) != 4 or any(not math.isfinite(v) or abs(v) > 1 for v in command):
            raise ValueError("Expected [pitch, roll, yaw, climb] in [-1, 1]")
        return self._advance("step", action=command)

    def step_expert(self) -> tuple[dict, float, bool, bool, dict]:
        """Advance one decision with the simulator's built-in racing controller."""
        return self._advance("step_expert")

    def close(self):
        """Release the child process. Calling close() again is safe."""
        self._closed = True
        self._active = False
        if self._process is None:
            return
        proc, self._process = self._process, None
        try:
            proc.stdin.close()
        except BrokenPipeError:
            pass
        try:
            proc.wait(timeout=2)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()
        finally:
            proc.stdout.close()
