import { Matrix4, Quaternion, Vector3 } from 'three';
import { TRACKS } from './tracks.js';
import { MAX_CLIMB, MAX_SPEED, MAX_TURN, clamp, flightPolicy, pilot, planFlight, wrap } from './controller.js';

export const DT = 1 / 120;
const G = 9.81, MASS = 0.68, ARM = 0.099, REACTION = 0.023;
const IX = 0.0032, IY = 0.0055, IZ = 0.0032;
const MOTOR_MAX = 5.9, MOTOR_MIN = 0.05, MOTOR_RESPONSE = 1 - Math.exp(-DT / 0.028);
const FRAME = 0.26, RADIUS = 0.19;

// Collision test between a swept sphere and one rectangular gate beam.
// The squared distance along the segment is quadratic between slab crossings.
// Minimising on each interval handles both high speeds and rounded corners.
function touchesBox(a, b, lo, hi) {
  const cuts = [0, 1], v = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  for (let j = 0; j < 3; j++) {
    if (Math.max(a[j], b[j]) < lo[j] - RADIUS || Math.min(a[j], b[j]) > hi[j] + RADIUS) return false;
    if (v[j] === 0) continue;
    const t0 = (lo[j] - a[j]) / v[j], t1 = (hi[j] - a[j]) / v[j];
    if (t0 > 0 && t0 < 1) cuts.push(t0);
    if (t1 > 0 && t1 < 1) cuts.push(t1);
  }
  cuts.sort((a, b) => a - b);
  for (let k = 1; k < cuts.length; k++) {
    const left = cuts[k - 1], right = cuts[k], mid = (left + right) / 2;
    let aa = 0, ab = 0;
    for (let j = 0; j < 3; j++) {
      const m = a[j] + mid * v[j];
      if (m >= lo[j] && m <= hi[j]) continue;
      aa += v[j] * v[j];
      ab += v[j] * (a[j] - (m < lo[j] ? lo[j] : hi[j]));
    }
    const t = aa ? clamp(-ab / aa, left, right) : left;
    let d2 = 0;
    for (let j = 0; j < 3; j++) {
      const x = a[j] + t * v[j];
      d2 += (x - clamp(x, lo[j], hi[j])) ** 2;
    }
    if (d2 <= RADIUS * RADIUS) return true;
  }
  return false;
}

function gateLocal(gate, point, depth) {
  const { center: c, normal: n } = gate;
  return [-(point.x - c.x) * n.z + (point.z - c.z) * n.x, point.y - c.y, depth];
}

// Match the square frame, narrower support posts and two-piece feet in
// world/course.js. Coordinates are local to the centre of the opening.
function gateBoxes(gate) {
  const w = gate.width / 2, h = gate.height / 2, d = FRAME / 2;
  const base = -gate.center.y;
  const boxes = [
    [[-w - FRAME, h, -d], [w + FRAME, h + FRAME, d]],
    [[-w - FRAME, -h - FRAME, -d], [w + FRAME, -h, d]],
  ];
  for (const side of [-1, 1]) {
    const x = side * (w + d);
    boxes.push(
      [[x - d, -h, -d], [x + d, h, d]],
      [[x - 0.08, base, -0.08], [x + 0.08, -h, 0.08]],
      [[x - 0.23, base, -0.355], [x + 0.23, base + 0.17, 0.355]],
      [[x - 0.18, base + 0.155, -0.285], [x + 0.18, base + 0.215, 0.285]],
    );
  }
  return boxes;
}

function testGates(sim, prev) {
  const gates = sim.track.gates, target = sim.passed % gates.length;
  let crossing = null;
  for (let i = 0; i < gates.length; i++) {
    const gate = gates[i], { center: c, normal: n } = gate;
    const z0 = (prev.x - c.x) * n.x + (prev.z - c.z) * n.z;
    const z1 = (sim.pos.x - c.x) * n.x + (sim.pos.z - c.z) * n.z;
    const d = Math.min(prev.y, sim.pos.y) <= 0.215 + RADIUS ? 0.355 : FRAME / 2;
    if (Math.min(z0, z1) > d + RADIUS || Math.max(z0, z1) < -d - RADIUS) continue;
    const w = gate.width / 2, h = gate.height / 2;
    const a = gateLocal(gate, prev, z0), b = gateLocal(gate, sim.pos, z1);
    const extent = w + FRAME / 2 + 0.23 + RADIUS;
    if (Math.min(a[0], b[0]) > extent || Math.max(a[0], b[0]) < -extent) continue;
    if (sim.gateBoxes[i].some(([lo, hi]) => touchesBox(a, b, lo, hi))) {
      sim.crash('Hit gate ' + (i + 1));
      return;
    }
    if (i === target && z0 < 0 && z1 >= 0) {
      const f = -z0 / (z1 - z0);
      const x = a[0] + f * (b[0] - a[0]), y = a[1] + f * (b[1] - a[1]);
      const margin = Math.min(w - Math.abs(x), h - Math.abs(y)) - RADIUS;
      if (margin > 0) crossing = { f, margin };
    }
  }
  if (!crossing) return;
  sim.passed++;
  sim.splits.push((sim.tick - 1 + crossing.f) * DT);
  sim.clearances.push(crossing.margin);
  sim.reward += 10;
  if (sim.passed === gates.length * sim.laps) {
    sim.status = 'finished';
    sim.reason = 'Course complete';
    sim.reward += 25;
    sim.elapsed = sim.splits.at(-1);
    sim.pos.lerpVectors(prev, sim.pos, crossing.f);
  }
}

function controlValue(input) {
  if (input === undefined) return 0;
  if (!Number.isFinite(input)) throw new TypeError('Stick inputs must be finite numbers');
  return clamp(input);
}

function seedPhases(seed) {
  let x = seed >>> 0;
  // Mix first so neighbouring episode IDs do not share a prevailing wind.
  x = Math.imul(x ^ (x >>> 16), 0x21f0aaad);
  x = Math.imul(x ^ (x >>> 15), 0x735a2d97);
  x ^= x >>> 15;
  return Array.from({ length: 5 }, () => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    return 2 * Math.PI * x / 4294967296;
  });
}

export class Simulation {
  constructor({ track = TRACKS[0], wind = 0, seed = 42, laps = 1, policy } = {}) {
    if (!Number.isFinite(wind) || wind < 0 || wind > 6) throw new RangeError('Wind must be in [0, 6] m/s');
    if (!Number.isSafeInteger(laps) || laps < 1) throw new RangeError('Laps must be a positive integer');
    if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
      throw new RangeError('Seed must be an unsigned 32-bit integer');
    }
    this.track = track;
    this.gateBoxes = track.gates.map(gateBoxes);
    this.windSpeed = wind;
    this.seed = seed;
    this.laps = laps;
    this.radius = RADIUS;
    this.policy = policy;
    this.phases = seedPhases(seed);
    this.pos = new Vector3();
    this.vel = new Vector3();
    this.wind = new Vector3();
    this.quat = new Quaternion();
    this.omega = new Vector3();
    this.motors = new Float64Array(4);
    // Keep each instance self-contained for parallel rollouts.
    this.scratch = {
      prev: new Vector3(), up: new Vector3(), right: new Vector3(), back: new Vector3(),
      basis: new Matrix4(), error: new Quaternion(), goal: new Quaternion(), drag: new Vector3(),
      mix: new Float64Array(4),
    };
    this.reset();
  }

  reset() {
    this.pos.copy(this.track.spawn);
    this.vel.set(0, 0, 0);
    this.omega.set(0, 0, 0);
    this.quat.identity();
    this.motors.fill(MASS * G / 4);
    this.tick = this.elapsed = this.passed = this.reward = this.targetHeading = 0;
    this.splits = [];
    this.clearances = [];
    this.status = 'flying';
    this.reason = '';
    this.updateWind();
    return this;
  }

  get policy() { return this._policy; }
  set policy(value) {
    this._policy = Object.freeze(flightPolicy(value));
    this.plan = planFlight(this.track, this._policy);
  }

  get speed() { return this.vel.length(); }
  get heading() {
    const { x, y, z, w } = this.quat;
    return Math.atan2(-2 * (x * z + w * y), 1 - 2 * (x * x + y * y));
  }

  updateWind() {
    const t = this.elapsed, [a, b, c, d, e] = this.phases, speed = this.windSpeed;
    if (!speed) { this.wind.set(0, 0, 0); return; }
    const angle = a + 0.46 * Math.sin(0.54 * t + b) + 0.12 * Math.sin(2.3 * t + d);
    const gust = speed * (1 + 0.26 * Math.sin(1.32 * t + c) + 0.13 * Math.sin(3.8 * t + e));
    this.wind.set(gust * Math.cos(angle), 0.09 * speed * Math.sin(2.6 * t + b), gust * Math.sin(angle));
  }

  // A velocity flight mode. The pilot supplies speed and turn commands,
  // leaving the onboard controller to manage the motors and tilt.
  actuate(input) {
    if (!input || typeof input !== 'object') throw new TypeError('Expected a stick command');
    const pitch = controlValue(input.pitch), roll = controlValue(input.roll);
    const turn = controlValue(input.yaw) * MAX_TURN, climb = controlValue(input.climb) * MAX_CLIMB;
    const { vel: v, quat: q, omega, motors } = this;
    const { up, right, back, basis, goal, error, mix } = this.scratch;
    const heading = this.heading, c = Math.cos(heading), s = Math.sin(heading);
    const scale = MAX_SPEED / Math.max(1, Math.hypot(pitch, roll));
    const vx = (pitch * s + roll * c) * scale, vz = (roll * s - pitch * c) * scale;
    // Feed forward still-air drag. Wind is an unobserved disturbance here.
    const drag = 0.10 + 0.018 * v.length();
    const ax = 3.8 * (vx - v.x) + drag * v.x;
    const az = 3.8 * (vz - v.z) + drag * v.z;
    const ay = G + clamp(5 * (climb - v.y) + (drag + 0.14) * v.y, -5, 7);
    const tilt = Math.min(1, ay * 1.12 / Math.max(1e-6, Math.hypot(ax, az)));
    up.set(ax * tilt, ay, az * tilt).normalize();
    this.targetHeading = wrap(heading + clamp(wrap(this.targetHeading + turn * DT - heading), -0.65, 0.65));
    back.set(-Math.sin(this.targetHeading), 0, Math.cos(this.targetHeading));
    back.setY(-back.dot(up) / up.y).normalize();
    right.crossVectors(up, back);
    goal.setFromRotationMatrix(basis.makeBasis(right, up, back));
    error.copy(q).conjugate().multiply(goal);
    const gain = error.w >= 0 ? 2 : -2;
    // Limit the requested tilt rate as the craft banks. On a rapid reversal,
    // the motors still need room to stop the previous rotation. Reserve
    // differential thrust by limiting collective and yaw demand as well.
    const upright = 1 - 2 * (q.x * q.x + q.z * q.z);
    const rateLimit = 5.5 + 4 * clamp((upright - 0.86) / 0.14, 0, 1);
    const tiltGain = Math.min(300, 26 * rateLimit / Math.max(1e-6, 2 * Math.hypot(error.x, error.z)));
    const tx = IX * (gain * tiltGain * error.x - 26 * omega.x);
    const ty = IY * (gain * 150 * error.y - 20 * (omega.y + turn));
    const tz = IZ * (gain * tiltGain * error.z - 26 * omega.z);
    const base = clamp(MASS * ay / (4 * Math.max(0.5, upright)), 1, 4);
    // Motor order front-left, front-right, rear-right, rear-left.
    const px = tx / (4 * ARM), py = clamp(ty / (4 * REACTION), -1, 1), pz = tz / (4 * ARM);
    mix[0] = px + py - pz;
    mix[1] = px - py + pz;
    mix[2] = -px + py + pz;
    mix[3] = -px - py - pz;
    let authority = 1;
    for (const u of mix) {
      if (u > 0) authority = Math.min(authority, (MOTOR_MAX - base) / u);
      if (u < 0) authority = Math.min(authority, (MOTOR_MIN - base) / u);
    }
    for (let i = 0; i < 4; i++) motors[i] += MOTOR_RESPONSE * (base + mix[i] * authority - motors[i]);
  }

  integrate() {
    const [fl, fr, rr, rl] = this.motors;
    const { omega: w, quat: q, vel: v } = this;
    const { up, drag } = this.scratch;
    const tx = ARM * (fl + fr - rr - rl), ty = REACTION * (fl - fr + rr - rl);
    const tz = ARM * (-fl + fr + rr - rl);
    // Euler's rigid body equations in principal axes, followed by a
    // normalised quaternion update using the new body angular velocity.
    const { x, y, z } = w;
    w.x += DT * (tx + (IY - IZ) * y * z) / IX;
    w.y += DT * (ty + (IZ - IX) * z * x) / IY;
    w.z += DT * (tz + (IX - IY) * x * y) / IZ;
    const h = DT / 2;
    q.set(q.x + h * (q.w * w.x + q.y * w.z - q.z * w.y),
      q.y + h * (q.w * w.y + q.z * w.x - q.x * w.z),
      q.z + h * (q.w * w.z + q.x * w.y - q.y * w.x),
      q.w - h * (q.x * w.x + q.y * w.y + q.z * w.z)).normalize();
    up.set(0, 1, 0).applyQuaternion(q);
    drag.subVectors(this.wind, v);
    const damping = 0.10 + 0.018 * drag.length();
    v.addScaledVector(up, DT * (fl + fr + rr + rl) / MASS);
    v.addScaledVector(drag, DT * damping);
    v.y += DT * (0.14 * drag.y - G);
    this.pos.addScaledVector(v, DT);
  }

  crash(reason) {
    this.status = 'crashed';
    this.reason = reason;
    this.reward -= 25;
  }

  autoAction() { return pilot(this); }

  step(input) {
    if (this.status !== 'flying') return 0;
    const { prev } = this.scratch;
    const startTime = this.elapsed;
    const goal = this.track.gates[this.passed % this.track.gates.length].center;
    prev.copy(this.pos);
    this.actuate(input === undefined ? this.autoAction() : input);
    this.integrate();
    this.elapsed = ++this.tick * DT;
    this.reward = 0;
    if (this.pos.y <= RADIUS) {
      this.pos.y = RADIUS;
      this.crash('Ground contact');
    } else if (Math.abs(this.pos.x) > 60 || Math.abs(this.pos.z) > 52 || this.pos.y > 25) {
      this.crash('Outside the flight area');
    } else {
      testGates(this, prev);
    }
    // Use the same target for both distances, including on a gate transition.
    // A finish may occur between ticks, so use the interpolated end time.
    this.reward += prev.distanceTo(goal) - this.pos.distanceTo(goal) - 0.2 * (this.elapsed - startTime);
    this.updateWind();
    return this.reward;
  }

  observe() {
    const gates = this.track.gates;
    const gate = gates[this.passed % gates.length], next = gates[(this.passed + 1) % gates.length];
    return {
      position: this.pos.toArray(), velocity: this.vel.toArray(), quaternion: this.quat.toArray(),
      angularVelocity: this.omega.toArray(), heading: this.heading, wind: this.wind.toArray(),
      motors: Array.from(this.motors), target: gate.center.toArray(), normal: gate.normal.toArray(),
      nextTarget: next.center.toArray(), width: gate.width, height: gate.height,
      passed: this.passed, elapsed: this.elapsed,
    };
  }
}
