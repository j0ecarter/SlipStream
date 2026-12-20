import { clamp, wrap, MAX_SPEED, MAX_TURN, MAX_CLIMB } from './controller.js';

// The Python demonstration uses one segment per gate on a standing-start lap.
export function readDemonstration(data, track, laps) {
  if (laps !== 1 || data.track !== track.id)
    throw Error('Select the matching course and one lap before importing this model.');
  if (data.version !== 1 || !Array.isArray(data.segments) || data.segments.length !== track.gates.length)
    throw Error('The model does not match this course.');
  for (const segment of data.segments) {
    if (!Array.isArray(segment) || !segment.length || segment.length > 3600) throw Error('Invalid gate segment.');
    for (const row of segment) {
      for (const key of ['position', 'velocity', 'command']) {
        const vector = row?.[key];
        if (
          !Array.isArray(vector) ||
          vector.length !== 3 ||
          !vector.every((x) => Number.isFinite(x) && Math.abs(x) <= 1000)
        )
          throw Error('Invalid reference vector.');
      }
      if (!Number.isFinite(row.yaw) || Math.abs(row.yaw) > 1 || !Number.isFinite(row.heading))
        throw Error('Invalid reference angle.');
    }
  }
  return { version: 1, track: data.track, segments: data.segments };
}

// Same decision interval and nearest-neighbour model as predict() in python/train.py.
export function imitationPilot(model) {
  let command;
  return (sim) => {
    if (sim.tick % 4 && command) return command;
    const pos = sim.pos.toArray(),
      vel = sim.vel.toArray();
    let best = Infinity,
      ref;
    for (const row of model.segments[sim.passed]) {
      let d = 0;
      for (let i = 0; i < 3; i++) d += (pos[i] - row.position[i]) ** 2 + ((vel[i] - row.velocity[i]) * 0.25) ** 2;
      if (d < best) {
        best = d;
        ref = row;
      }
    }
    const [x, y, z] = ref.command.map(
      (v, i) => v + 2.2 * (ref.position[i] - pos[i]) + 0.35 * (ref.velocity[i] - vel[i]),
    );
    const s = Math.sin(sim.heading),
      c = Math.cos(sim.heading);
    command = {
      pitch: clamp((x * s - z * c) / MAX_SPEED),
      roll: clamp((x * c + z * s) / MAX_SPEED),
      yaw: clamp(ref.yaw + (2.5 * wrap(ref.heading - sim.heading)) / MAX_TURN),
      climb: clamp(y / MAX_CLIMB),
    };
    return command;
  };
}
