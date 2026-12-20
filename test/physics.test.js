import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Vector3 } from 'three';
import { DT, Simulation } from '../src/sim/engine.js';
import { DEFAULT_POLICY, raceLine } from '../src/sim/controller.js';
import { TRACKS } from '../src/sim/tracks.js';

function apply(sim, input, ticks) {
  for (let i = 0; i < ticks; i++) sim.step(input);
  return sim;
}

test('neutral hover balances gravity, preserves the quaternion and charges only the time penalty', () => {
  const s = new Simulation();
  assert.equal(DT, 1 / 120);
  apply(s, {}, 1200);
  assert.equal(s.elapsed, 10);
  assert.ok(s.speed < 1e-10);
  assert.ok(s.pos.distanceTo(s.track.spawn) < 1e-10);
  assert.ok(Math.abs(s.quat.length() - 1) < 1e-12);
  assert.ok(Math.abs(s.motors[0] * 4 - 0.68 * 9.81) < 1e-10);
  assert.ok(Math.abs(s.reward + 0.2 * DT) < 1e-10);
  assert.equal(s.status, 'flying');
});

test('motor response has lag and the stabiliser brakes on release', () => {
  const s = new Simulation();
  const hover = s.motors[0];
  s.step({ pitch: 1 });
  assert.ok(s.motors[0] < hover && s.motors[2] > hover);
  assert.ok(s.motors[0] > 0.05);
  assert.ok(s.speed < 0.1);
  apply(s, { pitch: 1 }, 89);
  assert.ok(s.vel.z < -4);
  assert.ok(Math.abs(s.pos.y - 1.8) < 0.25);
  apply(s, {}, 360);
  assert.ok(s.speed < 0.01);
  assert.equal(s.status, 'flying');
});

test('positive pitch, roll, climb and yaw agree with the vehicle axes', () => {
  const right = apply(new Simulation(), { roll: 1 }, 75);
  const left = apply(new Simulation(), { roll: -1 }, 75);
  assert.ok(right.vel.x > 3 && left.vel.x < -3);
  assert.ok(Math.abs(left.vel.x + right.vel.x) < 1e-6);
  const up = apply(new Simulation(), { climb: 1 }, 90);
  assert.ok(up.vel.y > 3 && up.pos.y > up.track.spawn.y);
  const turn = apply(new Simulation(), { yaw: 1 }, 77);
  apply(turn, {}, 150);
  assert.ok(Math.abs(turn.heading - Math.PI / 2) < 0.05);
  apply(turn, { pitch: 1 }, 90);
  assert.ok(turn.vel.x > 4 && Math.abs(turn.vel.z) < 0.5);
});

test('rapid opposing stick commands leave enough motor authority for recovery', () => {
  const s = new Simulation({ wind: 6, seed: 0 });
  s.pos.y = 8;
  let state = 101;
  const axis = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2147483648 - 1;
  };
  for (let i = 0; i < 100; i++) {
    const input = { pitch: axis(), roll: axis(), yaw: axis(), climb: (8 - s.pos.y) / 3 + axis() * 0.4 };
    for (let j = 0; j < 12; j++) {
      s.step(input);
      const q = s.quat;
      assert.ok(1 - 2 * (q.x * q.x + q.z * q.z) > 0.2);
      assert.equal(s.status, 'flying');
    }
  }
  apply(s, {}, 360);
  assert.ok(s.speed < 1);
  assert.ok(s.omega.length() < 0.1);
});

test('wind is seeded, nonconstant, and reproducible across reset', () => {
  const s = new Simulation({ wind: 5, seed: 123 });
  const t = new Simulation({ wind: 5, seed: 124 });
  const initial = s.wind.toArray();
  assert.notDeepEqual(initial, t.wind.toArray());
  apply(s, {}, 240);
  assert.notDeepEqual(initial, s.wind.toArray());
  assert.ok(s.pos.distanceTo(s.track.spawn) > 0.02);
  const end = s.observe();
  s.reset();
  assert.deepEqual(s.wind.toArray(), initial);
  assert.equal(s.elapsed, 0);
  assert.equal(s.passed, 0);
  assert.deepEqual(apply(s, {}, 240).observe(), end);
});

test('observation, policy and map interfaces do not leak mutable state', () => {
  const p = { cruise: 8 };
  const s = new Simulation({ policy: p });
  p.cruise = 9;
  assert.equal(s.policy.cruise, 8);
  const prior = s.observe(), external = s.observe();
  for (const v of Object.values(external)) if (Array.isArray(v)) v.fill(999);
  const line = raceLine(s.track);
  assert.equal(line.length, 48 * s.track.gates.length);
  assert.deepEqual(line[0], s.track.gates[0].center);
  line[0].set(100, 100, 100);
  assert.deepEqual(raceLine(s.track)[0], s.track.gates[0].center);
  const oldSpeed = s.autoAction().pitch;
  s.policy = DEFAULT_POLICY;
  assert.ok(s.autoAction().pitch > oldSpeed);
  assert.deepEqual(s.observe(), prior);
});

test('bad inputs fail before they can contaminate the trajectory', () => {
  for (const settings of [
    { wind: 6.1 }, { wind: -1 }, { wind: NaN }, { laps: 0 }, { laps: 2.3 },
    { seed: Infinity }, { seed: -1 }, { seed: 2 ** 32 },
    { policy: { cruise: 13 } }, { policy: { turn: 1 } },
  ]) assert.throws(() => new Simulation(settings), RangeError);
  const s = new Simulation(), start = s.observe();
  assert.throws(() => s.step({ yaw: NaN }), TypeError);
  assert.throws(() => s.step({ climb: '1' }), TypeError);
  assert.deepEqual(start, s.observe());
  assert.deepEqual(apply(s, { roll: 10 }, 10).observe(),
    apply(new Simulation(), { roll: 1 }, 10).observe());
});

// Place the centre just before the plane and let the real integrator advance.
function crossing({ gate = 0, x = 0, y = 0, speed = 10, offset = 0.04 } = {}) {
  const s = new Simulation(), g = s.track.gates[gate];
  const right = new Vector3(-g.normal.z, 0, g.normal.x);
  s.pos.copy(g.center).addScaledVector(g.normal, -offset).addScaledVector(right, x);
  s.pos.y += y;
  s.vel.copy(g.normal).multiplyScalar(speed);
  s.step({});
  return s;
}

test('crossings are interpolated, ordered, one-way and counted only once', () => {
  const s = crossing();
  assert.equal(s.passed, 1);
  assert.ok(s.splits[0] > 0 && s.splits[0] < DT);
  assert.ok(Math.abs(s.clearances[0] - (1.9 - s.radius)) < 0.001);
  assert.ok(s.reward >= 9.8);
  s.step({});
  assert.equal(s.passed, 1);
  for (const options of [{ gate: 2 }, { speed: -10, offset: -0.04 }, { x: 3.5 }]) {
    const miss = crossing(options);
    assert.equal(miss.passed, 0);
    assert.equal(miss.status, 'flying');
  }
});

test('swept collisions include the entire drone, gate beams, base feet and supports', () => {
  for (const options of [
    { x: 2.25 }, { y: -1.85 }, { y: 1.82 },
    { x: 2.53, speed: 220, offset: 0.91 },
    { gate: 3, x: -2.53, y: -2.9 },
    { gate: 3, x: 2.85, y: -3.65, offset: 0.23 },
  ]) {
    const hit = crossing(options);
    assert.equal(hit.status, 'crashed', JSON.stringify(options));
    assert.match(hit.reason, /gate/i);
    assert.equal(hit.passed, 0);
    assert.ok(hit.reward < -20);
  }
  assert.equal(crossing({ x: 2.18 }).passed, 1);
  // This line passes outside the rounded top corner. A simple inflated box
  // test would give an incorrect collision.
  assert.equal(crossing({ x: 2.81, y: 2.31 }).status, 'flying');
});

test('ground, horizontal boundary and ceiling end the episode once', () => {
  for (const action of [{ climb: -1 }, { roll: -1 }, { climb: 1 }]) {
    const s = apply(new Simulation(), action, 1200);
    assert.equal(s.status, 'crashed');
    const end = s.observe();
    assert.equal(s.step(), 0);
    assert.deepEqual(s.observe(), end);
    assert.equal(s.reset().status, 'flying');
    assert.equal(s.reason, '');
  }
});

test('explicit expert commands reproduce the automatic rollout', () => {
  const s = new Simulation({ wind: 4 }), t = new Simulation({ wind: 4 });
  for (let i = 0; i < 1200; i++) {
    const action = s.autoAction();
    for (const u of Object.values(action)) assert.ok(Number.isFinite(u) && Math.abs(u) <= 1 + 1e-12);
    assert.equal(s.step(action), t.step());
  }
  assert.deepEqual(s.observe(), t.observe());
});

for (const track of TRACKS) {
  test(track.name + ' completes three laps in calm air and multiple wind fields', () => {
    for (const [wind, seed] of [[0, 0], [2, 42], [4, 1234], [6, 42], [6, 0xffffffff]]) {
      const s = new Simulation({ track, wind, seed, laps: 3 });
      while (s.status === 'flying' && s.elapsed < 180) {
        const reward = s.step();
        assert.ok(Number.isFinite(reward) && Math.abs(s.quat.lengthSq() - 1) < 1e-10);
        assert.ok(s.motors.every(m => m >= 0.05 - 1e-10 && m <= 5.9 + 1e-10));
      }
      assert.equal(s.status, 'finished', [wind, seed, s.reason, s.passed].join(' '));
      assert.equal(s.passed, 3 * track.gates.length);
      assert.equal(s.splits.length, s.passed);
      assert.equal(s.clearances.length, s.passed);
      assert.equal(s.elapsed, s.splits.at(-1));
      assert.ok(s.reward > 34);
      assert.ok(s.splits.every((t, i) => i === 0 || t > s.splits[i - 1]));
      assert.ok(Math.min(...s.clearances) > 0.3);
      const final = s.observe();
      assert.equal(s.step(), 0);
      assert.deepEqual(s.observe(), final);
      s.reset();
      assert.deepEqual(s.splits, []);
      assert.deepEqual(s.clearances, []);
    }
  });
}
