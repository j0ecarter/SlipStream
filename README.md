# Slipstream

A drone racing simulator built with Three.js. Fly a lap yourself, watch the autopilot, or train a pilot and see where it gains time. The browser and Python use the same 120 Hz flight model.

## Run it

Use Node.js 20 or newer.

```sh
npm install
npm start
```

Open [localhost:4173](http://127.0.0.1:4173) in a browser with WebGL 2. For a standalone copy, run `npm run build` and open `Slipstream.html`. Rebuild after editing the source.

Try **Start flight** on Alpine Circuit first. The orange gate is your next target. Click the course name to change tracks. After a run you can scrub the replay, switch cameras or download telemetry as CSV. The last ten replays stay in the open tab. Summaries and best times use local browser storage where available.

## Manual flight

Use **WASD** to move, **← →** to turn and **↑ ↓** to climb or descend. Hold **Shift** for full speed. Release the keys to brake. **Space** pauses or resumes, **C** changes camera and **R** resets the run. A standard gamepad works too.

## Train a pilot

**Training** tunes the autopilot for your current course, wind and lap count. Select **Use pilot** to fly the result. Export the JSON to keep it.

To compare the stock and tuned pilots on Alpine Circuit, run this from the project root.

```sh
npm run train -- --track alpine --wind 3 --seed 42 --generations 4 --out pilot-alpine.json
```

In this run the mean lap time dropped from 19.531 s to 15.057 s across the same three wind patterns. The tuned pilot then finished all four laps in fresh wind patterns, averaging 15.078 s. To watch it fly, set one lap and a 3 m/s breeze, then import `pilot-alpine.json` under **Training**.

For a different approach, Python can learn from one demonstration. Use Python 3.9+ with the standard library.

```sh
python3 python/train.py --track alpine --save imitation.json
```

Choose Alpine Circuit and one lap, then **Training → Import JSON → Use pilot**. Change the wind to see how well it recovers. Both pilots use the simulator's state. The FPV view is for the human pilot. This model has no camera-based navigation or real-aircraft calibration.

## Making changes

Start with [gate positions](src/sim/tracks.js), [flight dynamics](src/sim/engine.js) or the [autopilot](src/sim/controller.js). See the [flight model notes](src/sim/README.md) and [Python examples](python/README.md) for experiments.

```sh
npm test
python3 -m unittest discover -s python
```
