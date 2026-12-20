import { Quaternion, Vector3 } from 'three';
import { wrap } from './controller.js';

// Keep measurements independent of the display frame rate. Include the last
// step and every gate crossing even when it falls between the 30 Hz samples.
export function record(samples, sim, command) {
  if (sim.tick % 4 && samples.at(-1)?.passed === sim.passed && sim.status === 'flying') return;
  samples.push({
    elapsed: sim.elapsed,
    pos: sim.pos.clone(),
    vel: sim.vel.clone(),
    quat: sim.quat.clone(),
    heading: sim.heading,
    speed: sim.speed,
    passed: sim.passed,
    wind: sim.wind.clone(),
    motors: Array.from(sim.motors),
    command,
  });
}

export function atTime(samples, time) {
  let low = 0,
    high = samples.length - 1;
  if (time >= samples[high].elapsed) return samples[high];
  if (time <= samples[0].elapsed) return samples[0];
  while (high - low > 1) {
    const mid = (high + low) >> 1;
    if (samples[mid].elapsed <= time) low = mid;
    else high = mid;
  }
  const a = samples[low],
    b = samples[high],
    f = (time - a.elapsed) / (b.elapsed - a.elapsed);
  return {
    elapsed: time,
    pos: new Vector3().lerpVectors(a.pos, b.pos, f),
    vel: new Vector3().lerpVectors(a.vel, b.vel, f),
    quat: new Quaternion().slerpQuaternions(a.quat, b.quat, f),
    heading: a.heading + wrap(b.heading - a.heading) * f,
    speed: a.speed + (b.speed - a.speed) * f,
    passed: a.passed,
  };
}

export function csv(samples) {
  const fields =
    'time_s,x_m,y_m,z_m,vx_mps,vy_mps,vz_mps,qx,qy,qz,qw,speed_mps,heading_rad,passed,wind_x_mps,wind_y_mps,wind_z_mps,fl_N,fr_N,rr_N,rl_N,pitch,roll,yaw,climb';
  const rows = samples.map((s) => {
    const { pitch = 0, roll = 0, yaw = 0, climb = 0 } = s.command || {};
    return [
      s.elapsed,
      ...s.pos.toArray(),
      ...s.vel.toArray(),
      ...s.quat.toArray(),
      s.speed,
      s.heading,
      s.passed,
      ...s.wind.toArray(),
      ...s.motors,
      pitch,
      roll,
      yaw,
      climb,
    ]
      .map((x) => Number(x.toFixed(7)))
      .join(',');
  });
  return [fields, ...rows].join('\n') + '\n';
}
