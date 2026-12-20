import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { DT, Simulation } from '../src/sim/engine.js';
import { TRACKS } from '../src/sim/tracks.js';
import { flightPolicy } from '../src/sim/controller.js';
import { compareTrials, train } from '../src/sim/training.js';

test('ranking protects finishes and margin before pursuing faster times', () => {
  const good = { finishes: 2, passed: 16, clearance: 0.5, time: 20 };
  const ordered = [
    good,
    { ...good, clearance: 0.4 },
    { ...good, clearance: 1, time: 21 },
    { ...good, clearance: 0.25, time: 18 },
    { ...good, clearance: 0.2, time: 17 },
    { finishes: 1, passed: 15, clearance: 1, time: null },
    { finishes: 1, passed: 12, clearance: 1, time: null },
    { finishes: 0, passed: 14, clearance: 1, time: null },
    { finishes: 0, passed: 0, clearance: null, time: null },
  ];
  assert.deepEqual([...ordered].reverse().sort(compareTrials), ordered);
});

test('invalid inputs fail before flying', () => {
  for (const options of [
    { track: 'unknown' }, { track: null }, { wind: NaN }, { wind: -1 }, { wind: 7 },
    { seed: -1 }, { seed: 2 ** 32 }, { laps: 1.1 }, { laps: 0 }, { laps: 4 },
    { generations: 0 }, { generations: 101 }, { generations: Infinity },
  ]) {
    assert.throws(() => train(options).next(), RangeError);
  }
});

test('an exported pilot reproduces the recorded gust flights and held-out result', () => {
  const track = TRACKS[0];
  const rounds = [...train({ track, wind: 2, seed: 0xffffffff, generations: 2 })];
  const [first, last] = rounds;
  assert.equal(rounds.length, 2);
  assert.equal(last.generation, 2);
  assert.ok(last.episodes > first.episodes);
  assert.equal(last.trainSeeds.length, 3);
  assert.equal(last.trainSeeds[0], last.seed);
  assert.deepEqual(first.trainSeeds, last.trainSeeds);
  const seeds = [...last.trainSeeds, ...first.validationSeeds, ...last.validationSeeds];
  assert.equal(new Set(seeds).size, seeds.length);
  assert.equal(last.validated, true);
  assert.equal(last.success, 1);
  assert.equal(last.validationWind, last.wind);
  assert.equal(last.trials, last.validationSeeds.length);
  assert.deepEqual(flightPolicy(last.policy), last.policy);
  assert.deepEqual(JSON.parse(JSON.stringify(last)), last);

  for (const [cases, policy, expectedTime, expectedMargin] of [
    [last.trainSeeds, {}, last.baselineTime, last.baselineClearance],
    [last.trainSeeds, last.policy, last.bestTime, last.clearance],
    [last.validationSeeds, last.policy, last.validationTime, last.validationClearance],
  ]) {
    let time = 0, margin = Infinity;
    for (const seed of cases) {
      const sim = new Simulation({ track, wind: last.wind, policy, seed });
      for (let i = 0; i < 90 / DT && sim.status === 'flying'; i++) sim.step();
      assert.equal(sim.status, 'finished');
      time += sim.elapsed;
      margin = Math.min(margin, ...sim.clearances);
    }
    assert.equal(time / cases.length, expectedTime);
    assert.equal(margin, expectedMargin);
  }
});

test('calm search is repeatable, improves the stock pilot and checks a breeze', () => {
  const options = { track: 'alpine', generations: 3, seed: 42 };
  const rounds = [...train(options)];
  const last = rounds.at(-1);
  assert.equal(last.wind, 0);
  assert.equal(last.validationWind, 0.75);
  assert.equal(last.trainSeeds.length, 1);
  assert.equal(last.validated, true);
  assert.ok(last.clearance >= last.marginGoal);
  assert.ok(last.bestTime < last.baselineTime);
  // Browser postMessage transfers a copy. An in-process consumer should
  // likewise be free to modify a preview without affecting later rounds.
  const iterator = train(options);
  const preview = iterator.next().value;
  preview.policy.cruise = -100;
  preview.trainSeeds.pop();
  assert.deepEqual([...iterator], rounds.slice(1));
});

test('High Pass training at maximum wind leaves headroom for other gusts', () => {
  const track = TRACKS.find(t => t.id === 'high');
  const run = [...train({ track, wind: 6, seed: 42, generations: 4 })].at(-1);
  assert.equal(run.validated, true);
  assert.ok(run.clearance >= run.marginGoal);
  assert.ok(run.marginGoal > 0.8);
  for (const seed of [0, 1, 7, 9999]) {
    assert.ok(!run.trainSeeds.includes(seed) && !run.validationSeeds.includes(seed));
    const sim = new Simulation({ track, wind: 6, seed, laps: 2, policy: run.policy });
    for (let i = 0; i < 180 / DT && sim.status === 'flying'; i++) sim.step();
    assert.equal(sim.status, 'finished', 'unseen seed ' + seed);
  }
});

test('CLI exports JSON to stdout or a new file and never overwrites', t => {
  const cli = fileURLToPath(new URL('../tools/train.js', import.meta.url));
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
  const bad = run('--track', 'nowhere');
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /Unknown track/);
  assert.equal(bad.stdout, '');
  const args = ['--generations', '1', '--laps', '2', '--seed', '0'];
  const good = run(...args);
  assert.equal(good.status, 0, good.stderr);
  const pilot = JSON.parse(good.stdout);
  assert.equal(pilot.laps, 2);
  assert.equal(pilot.generation, 1);
  assert.equal(pilot.seed, 0);
  assert.equal(pilot.validated, true);
  assert.deepEqual(flightPolicy(pilot.policy), pilot.policy);
  const folder = mkdtempSync(join(tmpdir(), 'slipstream-test-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const file = join(folder, 'pilot.json');
  const save = run(...args, '--out', file);
  assert.equal(save.status, 0, save.stderr);
  assert.equal(save.stdout, '');
  assert.equal(readFileSync(file, 'utf8'), good.stdout);
  assert.equal(run('--generations', '1', '--out', file).status, 1);
  assert.equal(readFileSync(file, 'utf8'), good.stdout);
});
