import test from 'node:test';
import assert from 'node:assert/strict';
import { Simulation } from '../src/sim/engine.js';
import { TRACKS } from '../src/sim/tracks.js';
import { record, atTime, csv } from '../src/sim/recorder.js';
import { readDemonstration, imitationPilot } from '../src/sim/imitation.js';
import { clock } from '../src/ui/instruments.js';

test('recordings keep gate transitions and the exact finish, and export a consistent CSV', () => {
  const sim = new Simulation(),
    frames = [];
  record(frames, sim);
  while (sim.status === 'flying' && sim.elapsed < 60) {
    const action = sim.autoAction();
    sim.step(action);
    record(frames, sim, action);
  }
  assert.equal(sim.status, 'finished');
  assert.equal(atTime(frames, -1).elapsed, 0);
  assert.equal(atTime(frames, 60).elapsed, sim.elapsed);
  assert.equal(frames.filter((f, i) => i && f.passed > frames[i - 1].passed).length, sim.track.gates.length);
  const sample = atTime(frames, 1.239);
  assert.equal(sample.elapsed, 1.239);
  assert.ok(Math.abs(sample.quat.length() - 1) < 1e-8);
  assert.ok(frames.every((f, i) => !i || f.elapsed > frames[i - 1].elapsed));
  const rows = csv(frames)
    .trim()
    .split('\n')
    .map((line) => line.split(','));
  assert.equal(rows.length, frames.length + 1);
  assert.ok(rows.slice(1).every((r) => r.length === rows[0].length && r.every((v) => Number.isFinite(Number(v)))));
  assert.equal(clock(59.9996), '01:00.000');
  assert.equal(clock(sim.elapsed), clock(frames.at(-1).elapsed));
});

test('replay interpolates yaw across the wrap without a full turn', () => {
  const sim = new Simulation(),
    frames = [];
  sim.quat.setFromAxisAngle(sim.pos.clone().set(0, 1, 0), Math.PI - 0.05);
  record(frames, sim);
  sim.quat.setFromAxisAngle(sim.pos.clone().set(0, 1, 0), -Math.PI + 0.05);
  sim.elapsed = 1;
  record(frames, sim);
  assert.ok(Math.abs(Math.abs(atTime(frames, 0.5).heading) - Math.PI) < 1e-9);
});

test('imported demonstrations check the course, dimensions and decision rate', () => {
  const sim = new Simulation(),
    track = TRACKS[0];
  const row = { position: sim.pos.toArray(), velocity: [0, 0, 0], heading: 0, command: [0, 0, -6], yaw: 0.3 };
  const model = { version: 1, track: 'alpine', segments: track.gates.map(() => [row]) };
  const run = imitationPilot(readDemonstration(model, track, 1));
  assert.throws(() => readDemonstration(model, TRACKS[1], 1));
  assert.throws(() => readDemonstration(model, track, 2));
  const first = run(sim);
  assert.deepEqual(first, { pitch: 0.5, roll: 0, climb: 0, yaw: 0.3 });
  sim.step(first);
  assert.equal(run(sim), first);
  for (let i = 0; i < 3; i++) sim.step(first);
  assert.notEqual(run(sim), first);
  row.velocity[0] = Infinity;
  assert.throws(() => readDemonstration(model, track, 1));
});
