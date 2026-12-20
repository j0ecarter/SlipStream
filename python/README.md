# Flying Slipstream from Python

Use Python 3.9+ and Node.js 20+. Run the commands below from the project root.
The Python side uses only the standard library. Each `FlightEnv` starts a Node
process on the first reset and communicates through local pipes. Physics,
collisions, weather, scoring and the expert pilot come from the same JavaScript
modules as the interactive simulator. No browser, GPU, network service or
real-time clock is involved.

## First experiment

```sh
npm install
python3 python/train.py --track alpine --save imitation.json
python3 python/train.py --load imitation.json --wind 5 --seed 17
python3 -m unittest discover -s python
```

The first flight records one calm-weather demonstration. The next flight tests
the learned pilot in a 3 m/s wind with a different seed. The second Python command
reuses the saved model without calling the expert. `--save` creates a new file
and will fail if the path already exists. Omit it for an in-memory run.

The learner uses nearest-neighbour regression. At each decision it finds a
demonstrated position and velocity on the current leg, predicts the associated
world-space velocity and yaw commands, then corrects deviations in position,
velocity and heading. Set the correction terms to zero in `predict()` and
compare the number of gates cleared across seeds to see what feedback adds.

To watch the model fly, select the same course in the simulator, set one lap
and choose **Training → Import JSON → Use pilot**. The browser reads the saved
demonstration and applies the same feedback at 30 Hz. It uses seed 42. For a
matching Python run, use `--seed 42` and the same wind setting. Refit after
changing the track or physics. The model uses position, velocity and heading.
It doesn't analyse camera images.

## Write a control loop

From the project root, save this script next to `package.json` or use an
interactive Python session.

```python
from python.slipstream import FlightEnv

with FlightEnv(track="switchback", wind=2, repeat=4) as env:
    obs, info = env.reset(seed=21)
    total = 0.0
    while True:
        action = env.expert_action()  # Replace this line with your own policy.
        obs, reward, terminated, truncated, info = env.step(action)
        total += reward
        if terminated or truncated:
            print(info["status"], info["passed"], info["elapsed"], total)
            break
```

- `reset(seed=...)` returns the initial observation and metadata. A supplied
  seed affects that episode. Calling `reset()` again uses the constructor seed.
- `step([pitch, roll, yaw, climb])` holds a command for `repeat` physics ticks.
  Each control is between −1 and +1. Positive values mean forward, right,
  turn right and ascend, respectively. The controller stabilises velocity.
  All zeros request a hover. Horizontal speed is capped at 12 m/s, climb
  request at 5 m/s and yaw request at 140 degrees per second.
- `expert_action()` queries the teacher without advancing. For exact expert
  demonstrations set `repeat=1`, or call `step_expert()` to let the teacher
  recompute its command at every tick even when `repeat` is larger.
- `terminated` marks a finish or crash. `truncated` marks the time limit.
  A step stops at the first of these events. Reset before continuing.
  `reward` sums the simulator's per-tick rewards for that step.
- Use a `with` block or call `close()` to release the Node process. Reuse one
  context across episodes. Create separate instances for concurrent workers.

| Constructor option | Default | Meaning |
| --- | --- | --- |
| `track` | `"alpine"` | `alpine`, `switchback` or `high` |
| `wind` | `0.0` | Nominal wind from 0 to 6 m/s |
| `seed` | `42` | Integer from 0 through 4294967295 |
| `laps` | `1` | Number of laps to fly |
| `repeat` | `4` | 1 to 120 ticks per decision. Four ticks gives 30 Hz |
| `max_seconds` | `120.0` | Episode limit in simulated seconds, rounded up to a tick |
| `policy` | `None` | Optional overrides for the built-in expert pilot |

`obs` and `info` are plain dictionaries. This interface follows the five-value
step convention. For a reinforcement learning library that requires a
Gymnasium subclass, wrap it and choose observation features and scaling
appropriate to the learning problem.

| Observation key | Meaning |
| --- | --- |
| `position`, `velocity`, `wind` | World vectors, in m or m/s. Axes are east, up, south. Launch faces negative Z |
| `quaternion`, `angularVelocity` | Body orientation in XYZW order and body angular rate in rad/s |
| `heading`, `motors` | Rightward heading from launch in radians and four motor forces in newtons |
| `target`, `normal`, `nextTarget` | Current gate centre, forward direction and following gate centre |
| `width`, `height` | Current gate's clear dimensions in metres |
| `passed`, `elapsed` | Total gates cleared and simulated seconds |

`info` reports `status`, `reason`, `elapsed`, `speed`, `passed`, `total_gates`,
`splits` (cumulative gate times), `clearances` (margin to the nearest edge in
metres, accounting for drone radius at each gate crossing), `ticks` and `dt`
(seconds per tick).

## Reuse gains from the JavaScript trainer

Generate a controller with `node tools/train.js --wind 3 --out gains.json`.
Load its parameters directly into the expert.

```python
import json
from pathlib import Path
from python.slipstream import FlightEnv

result = json.loads(Path("gains.json").read_text())
with FlightEnv(track=result["trackId"], wind=result["validationWind"],
               laps=result["laps"], policy=result["policy"],
               repeat=12, max_seconds=90 * result["laps"]) as env:
    for seed in result["validationSeeds"]:
        env.reset(seed=seed)
        while True:
            _, _, done, timeout, info = env.step_expert()
            if done or timeout:
                print(seed, info["status"], info["elapsed"])
                break
```
