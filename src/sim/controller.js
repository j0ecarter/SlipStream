import { Vector3 } from 'three';

export const DEFAULT_POLICY = Object.freeze({ cruise: 9, cornering: 5.5, lookahead: 0.18, response: 2.4 });
export const POLICY_RANGES = Object.freeze({
  cruise: [5, 12], cornering: [2, 10], lookahead: [0.03, 0.45], response: [0.8, 5],
});
export const MAX_SPEED = 12, MAX_CLIMB = 5, MAX_TURN = 140 * Math.PI / 180;
export const clamp = (x, min = -1, max = 1) => Math.min(max, Math.max(min, x));
export const wrap = angle => Math.atan2(Math.sin(angle), Math.cos(angle));

export function flightPolicy(p = {}) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) throw new TypeError('Expected a pilot policy object');
  for (const [name, value] of Object.entries(p)) {
    if (!Object.hasOwn(POLICY_RANGES, name)) throw new RangeError('Unknown policy key ' + name);
    const [low, high] = POLICY_RANGES[name];
    if (!Number.isFinite(value) || value < low || value > high) {
      throw new RangeError(name + ' must be between ' + low + ' and ' + high);
    }
  }
  return { ...DEFAULT_POLICY, ...p };
}

// Cubic Hermite arcs join at gate centres with a common tangent direction.
// The launch leg is followed by two laps so previews can cross the lap seam.
// Positions and directions are independent of the optimised speed profile.
const N = 48;
const pathCache = new WeakMap();
function geometry(track) {
  if (pathCache.has(track)) return pathCache.get(track);
  const { spawn, gates } = track, n = gates.length;
  const nodes = gates.map((g, i) => {
    const prev = gates[(i + n - 1) % n].center, next = gates[(i + 1) % n].center;
    const slope = (next.y - prev.y) / (prev.distanceTo(g.center) + next.distanceTo(g.center));
    return { p: g.center, t: g.normal.clone().setY(slope).normalize() };
  });
  const route = [{ p: spawn, t: new Vector3(0, 0, -1) }, ...nodes, ...nodes, nodes[0]];
  const points = [];
  for (let j = 0; j < route.length - 1; j++) {
    const a = route[j], b = route[j + 1], d = a.p.distanceTo(b.p);
    const length = d * (1 + 0.18 * (1 - a.t.dot(b.t)));
    for (let k = 0; k < N; k++) {
      const u = k / N, u2 = u * u, u3 = u2 * u;
      const p = a.p.clone().lerp(b.p, 3 * u2 - 2 * u3)
        .addScaledVector(a.t, length * (u3 - 2 * u2 + u))
        .addScaledVector(b.t, length * (u3 - u2));
      const t = b.p.clone().sub(a.p).multiplyScalar(6 * u - 6 * u2)
        .addScaledVector(a.t, length * (3 * u2 - 4 * u + 1))
        .addScaledVector(b.t, length * (3 * u2 - 2 * u)).normalize();
      points.push({ p, t });
    }
  }
  points.push(nodes[0]);
  for (let i = 0; i < points.length; i++) {
    const here = points[i], next = points[i + 1] ?? here, prev = points[i - 1] ?? here;
    here.ds = here.p.distanceTo(next.p);
    here.curvature = prev.t.distanceTo(next.t) / (here.ds + (prev.ds || 0));
    here.delta = next.p.clone().sub(here.p);
    here.invSq = 1 / (here.delta.lengthSq() || 1);
  }
  pathCache.set(track, points);
  return points;
}

// One complete lap for course paint and maps. The first sample is gate 1.
// Return independent vectors so flattening a map never changes flight.
export function raceLine(track) {
  return geometry(track).slice(N, N * (1 + track.gates.length)).map(({ p }) => p.clone());
}

// Bound v² by a_lat / curvature, then enforce acceleration and braking
// constraints in distance coordinates, both sides of each corner.
export function planFlight(track, policy) {
  const points = geometry(track), speeds = new Float64Array(points.length);
  for (let i = 0; i < points.length; i++) {
    const { t, curvature } = points[i];
    speeds[i] = Math.min(policy.cruise ** 2, policy.cornering / Math.max(1e-6, curvature),
      (0.86 * MAX_CLIMB / Math.max(1e-6, Math.abs(t.y))) ** 2);
  }
  for (let i = speeds.length - 2; i >= 0; i--) {
    speeds[i] = Math.min(speeds[i], speeds[i + 1] + 2 * 4.0 * points[i].ds);
  }
  for (let i = 1; i < speeds.length; i++) {
    speeds[i] = Math.min(speeds[i], speeds[i - 1] + 2 * 3.8 * points[i - 1].ds);
  }
  for (let i = 0; i < speeds.length; i++) speeds[i] = Math.sqrt(speeds[i]);
  return { points, speeds };
}

function project(points, pos, start) {
  let best = Infinity, index = start, fraction = 0;
  for (let i = start; i < start + N; i++) {
    const { p, delta, invSq } = points[i];
    const x = pos.x - p.x, y = pos.y - p.y, z = pos.z - p.z;
    const f = clamp((x * delta.x + y * delta.y + z * delta.z) * invSq, 0, 1);
    const d = (x - f * delta.x) ** 2 + (y - f * delta.y) ** 2 + (z - f * delta.z) ** 2;
    if (d < best) { best = d; index = i; fraction = f; }
  }
  return { index, fraction };
}

// This pilot has perfect state and knows the gate map. It only produces
// stick inputs. It cannot teleport, change the wind, or bypass gate checks.
export function pilot(sim) {
  const { pos, passed, track, policy, plan, heading } = sim;
  const { points, speeds } = plan, n = track.gates.length;
  const leg = passed === 0 ? 0 : 1 + ((passed - 1) % n);
  const { index, fraction } = project(points, pos, leg * N);
  const correction = points[index].p.clone().addScaledVector(points[index].delta, fraction).sub(pos);
  // Previewing velocity compensates for the attitude and velocity loop delay.
  let i = index, ds = speeds[i] * policy.lookahead + fraction * points[i].ds;
  while (ds > points[i].ds && i < points.length - 2) ds -= points[i++].ds;
  const f = clamp(ds / points[i].ds, 0, 1);
  const aim = points[i].t.clone().lerp(points[i + 1].t, f).normalize();
  const yawError = wrap(Math.atan2(aim.x, -aim.z) - heading);
  const v = aim.multiplyScalar(speeds[i] + f * (speeds[i + 1] - speeds[i]));
  v.addScaledVector(correction, policy.response);
  // A missed gate still needs a forward crossing. Back up for another entry.
  const gate = track.gates[passed % n];
  if (pos.clone().sub(gate.center).dot(gate.normal) >= 0 && index >= (leg + 1) * N - 2) {
    v.copy(gate.center).addScaledVector(gate.normal, -4).sub(pos).multiplyScalar(1.5);
  }
  const c = Math.cos(heading), s = Math.sin(heading);
  const scale = 1 / Math.max(MAX_SPEED, Math.hypot(v.x, v.z));
  return {
    pitch: clamp((s * v.x - c * v.z) * scale), roll: clamp((c * v.x + s * v.z) * scale),
    climb: clamp(v.y / MAX_CLIMB), yaw: clamp(5.5 * yawError / MAX_TURN),
  };
}
