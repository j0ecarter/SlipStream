"""Fit a course-specific imitation pilot from one demonstration, then test it.

The model is a nearest-neighbour regressor in position and velocity space.
It predicts the expert's world velocity command and yaw rate. A proportional
tracking correction steers it back toward nearby demonstrated states. It uses
neither the simulator's path planner nor its expert commands at evaluation.
"""

from __future__ import annotations

import argparse
import json
import math
from pathlib import Path

if __package__:
    from .slipstream import FlightEnv
else:
    from slipstream import FlightEnv

MAX_XZ, MAX_Y, MAX_YAW = 12.0, 5.0, math.radians(140)


def clip(v):
    return max(-1.0, min(1.0, v))


def record(obs, action):
    """Convert body pitch and roll to world-space commands for regression."""
    pitch, roll, yaw, climb = action
    heading = obs["heading"]
    s, c = math.sin(heading), math.cos(heading)
    return {
        "position": obs["position"], "velocity": obs["velocity"],
        "heading": heading, "yaw": yaw,
        "command": [MAX_XZ * (pitch * s + roll * c), MAX_Y * climb,
                    MAX_XZ * (roll * s - pitch * c)],
    }


def fit(track):
    """Collect state/action pairs at 30 Hz while the teacher flies at 120 Hz."""
    with FlightEnv(track=track, repeat=4) as env:
        obs, info = env.reset()
        segments = [[] for _ in range(info["total_gates"])]
        while True:
            segments[obs["passed"]].append(record(obs, env.expert_action()))
            obs, _, done, timeout, info = env.step_expert()
            if done or timeout:
                if info["status"] != "finished":
                    raise RuntimeError("Demonstration failed: " + info["reason"])
                return {"version": 1, "track": track, "segments": segments}


def predict(model, obs):
    """Query the nearest demonstrated state for this gate at each decision."""
    position, velocity = obs["position"], obs["velocity"]

    def distance(row):
        # A velocity mismatch of 4 m/s counts like a position mismatch of 1 m.
        return sum((p - q) ** 2 for p, q in zip(position, row["position"])) + (
            0.25 ** 2 * sum((v - u) ** 2 for v, u in zip(velocity, row["velocity"]))
        )

    ref = min(model["segments"][obs["passed"]], key=distance)
    # Track the local state instead of replaying controls by timestamp.
    x, y, z = [
        ref["command"][i] + 2.2 * (ref["position"][i] - position[i])
        + 0.35 * (ref["velocity"][i] - velocity[i])
        for i in range(3)
    ]
    heading = obs["heading"]
    s, c = math.sin(heading), math.cos(heading)
    yaw_error = math.remainder(ref["heading"] - heading, math.tau)
    return [clip((x * s - z * c) / MAX_XZ), clip((x * c + z * s) / MAX_XZ),
            clip(ref["yaw"] + 2.5 * yaw_error / MAX_YAW), clip(y / MAX_Y)]


def evaluate(model, wind=3.0, seed=2718):
    """Fly the fitted policy with a fresh seed and configurable disturbance."""
    with FlightEnv(track=model["track"], wind=wind, repeat=4) as env:
        obs, info = env.reset(seed=seed)
        if len(model["segments"]) != info["total_gates"]:
            raise ValueError("Gate count changed. Fit a new model for this track.")
        total_reward = 0.0
        while True:
            obs, reward, done, timeout, info = env.step(predict(model, obs))
            total_reward += reward
            if done or timeout:
                return dict(info, total_reward=total_reward)


def load_model(path):
    """Validate the learned state before starting an evaluation flight."""
    model = json.loads(path.read_text(encoding="utf8"))
    if (not isinstance(model, dict) or model.get("version") != 1 or
            not isinstance(model.get("track"), str) or
            not isinstance(model.get("segments"), list) or not model["segments"]):
        raise ValueError("Expected a version 1 imitation model")
    for segment in model["segments"]:
        if not isinstance(segment, list) or not segment:
            raise ValueError("Every gate needs at least one reference state")
        for state in segment:
            if not isinstance(state, dict):
                raise ValueError("Invalid reference state")
            values = [state.get("heading"), state.get("yaw")]
            for key in ("position", "velocity", "command"):
                vector = state.get(key)
                if not isinstance(vector, list) or len(vector) != 3:
                    raise ValueError(f"Expected three numbers for {key}")
                values.extend(vector)
            if any(type(v) not in (int, float) or not math.isfinite(v) for v in values):
                raise ValueError("Reference states must contain finite numbers")
    return model


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group()
    source.add_argument("--track", choices=("alpine", "switchback", "high"),
                        default="alpine")
    source.add_argument("--load", type=Path, help="evaluate an existing model")
    parser.add_argument("--wind", type=float, default=3.0, help="test wind in m/s (0–6)")
    parser.add_argument("--seed", type=int, default=2718, help="test seed (unsigned 32-bit)")
    parser.add_argument("--save", type=Path, help="create a new JSON model file")
    args = parser.parse_args()
    if not (0 <= args.wind <= 6 and 0 <= args.seed <= 0xffffffff):
        parser.error("wind must be in [0, 6] and seed in [0, 4294967295]")
    try:
        model = load_model(args.load) if args.load else fit(args.track)
        print(f"{model['track']}  |  {sum(map(len, model['segments']))} reference states")
        result = evaluate(model, wind=args.wind, seed=args.seed)
        if args.save:
            with args.save.open("x", encoding="utf8") as f:
                json.dump(model, f, allow_nan=False, separators=(",", ":"))
    except (OSError, ValueError, RuntimeError, OverflowError) as error:
        parser.error(str(error))
    print(f"{result['status']}  |  {result['passed']}/{result['total_gates']} gates"
          f"  |  {result['elapsed']:.3f} s  |  reward {result['total_reward']:.2f}")
    if result["status"] != "finished":
        print(result["reason"])
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
