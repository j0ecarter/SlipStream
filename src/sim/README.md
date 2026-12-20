# Flight model

Run a race without graphics from the project root.

```sh
node --input-type=module <<'JS'
import { Simulation } from './src/sim/engine.js';
import { TRACKS } from './src/sim/tracks.js';

const sim = new Simulation({ track: TRACKS[1], wind: 3, seed: 42 });
while (sim.status === 'flying' && sim.elapsed < 90) sim.step();
console.log(sim.status, sim.elapsed, sim.splits);
JS
```

`step()` flies the expert for 1/120 second. Pass a command to take over, e.g. `step({ pitch: 0.5 })`. An empty command requests zero speed. `observe()` returns a snapshot and `reset()` restarts the episode. The training loop, graphics and Python bridge all call this same engine.

## Controls

The input axes run from −1 to 1. Positive pitch requests forward motion, roll requests motion to the right, yaw turns right and climb raises altitude. The horizontal limit is 12 m/s, vertical limit 5 m/s and turn rate 140°/s. These are requested speeds. Inertia and gusts affect actual motion.

The velocity controller sets a thrust direction and a quaternion controller requests torques. The mixer allocates the demand across four motors with a 28 ms response time. The integrator uses Euler's rigid-body equations, gravity and drag relative to moving air.

| Quantity | Value |
| --- | --- |
| Mass | 0.68 kg |
| Principal inertia (X, Y, Z) | 0.0032, 0.0055, 0.0032 kg m² |
| Rotor offsets | ±0.099 m along X and Z |
| Motor order | Front left, front right, rear right, rear left |
| Thrust per motor | 0.05–5.9 N |
| Nominal wind | 0–6 m/s with seeded gusts |
| Collision radius | 0.19 m |

## Race rules

Coordinates in [tracks.js](tracks.js) are east, up and south in metres. Start facing −Z. Keep the first gate straight ahead and avoid coincident gates or tight reversals. The simulator checks a swept sphere against the ground, frames, supports and feet. The field extends 60 m east and west, 52 m north and south and 25 m up. Banners and scenery are decorative.

Pass each opening in order from the entry side. Splits are cumulative seconds interpolated at the gate plane. Clearance is the nearest opening-edge distance at that crossing minus the aircraft radius. Every lap ends at the last gate. The first starts from hover and later laps include the closing bend.

Each tick rewards the decrease in metres to the target, charges 0.2 per second and awards 10 per crossing. Finishing adds 25. Crashing costs 25.

## Tuning

```sh
npm run train -- --track alpine --wind 3 --seed 42 --laps 1 --generations 4 --out pilot-alpine.json
```

The built-in pilot follows cubic Hermite curves through the known gate centres. Curvature, climb and braking limits shape its speed profile. The four settings are cruise speed (m/s), cornering acceleration (m/s²), lookahead (s) and position correction gain (1/s).

Cross-entropy search tests eight proposals per generation. It retains the previous winner and updates the sampling distribution from the best three candidates. Ranking favours completed flights and gate count, then minimum clearance up to a target of 0.35 + 0.08 × wind metres, then mean race time. Each training flight has a 90-second limit per lap.

With wind enabled, the trainer compares all candidates on the same three gust patterns. Calm air needs only one run. Four separate seeds test each winner. When training in calm air, validation adds 0.75 m/s wind. The exported JSON includes the seeds, settings and results. A null time means one or more flights failed.

This is an idealised control experiment. State and the gate map are exact, with no sensor noise, battery drain, prop wash or hardware calibration.
