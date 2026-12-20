import { DT, Simulation } from './engine.js';
import { TRACKS } from './tracks.js';
import { DEFAULT_POLICY, POLICY_RANGES } from './controller.js';

const keys = Object.keys(POLICY_RANGES);
const population = 8;
const eliteCount = 3;
const timeoutPerLap = 90;
const weatherPool = 24;

function randomSource(seed) {
  // Mulberry32. Keep the search stream independent of the simulated weather.
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let n = Math.imul(state ^ (state >>> 15), 1 | state);
    n ^= n + Math.imul(n ^ (n >>> 7), 61 | n);
    return ((n ^ (n >>> 14)) >>> 0) / 4294967296;
  };
}

function parameters(get) {
  return Object.fromEntries(keys.map(key => [key, get(key, ...POLICY_RANGES[key])]));
}

function bounded(values) {
  return parameters((key, min, max) =>
    Math.min(max, Math.max(min, Math.round(values[key] * 1e5) / 1e5)));
}

// Keep the user's weather and spread two more training runs around the
// compass. Sample wind at launch only, without inspecting any flight result.
function scenarios(course, wind, episodeSeed) {
  if (!wind) return [episodeSeed(0)];
  const candidates = Array.from({ length: weatherPool }, (_, i) => {
    const seed = episodeSeed(i);
    const w = new Simulation({ track: course, wind, seed }).wind;
    return { seed, angle: Math.atan2(w.z, w.x) };
  });
  const first = candidates.shift();
  const seeds = [first.seed];
  for (const turn of [-1, 1]) {
    const target = first.angle + turn * 2 * Math.PI / 3;
    candidates.sort((a, b) => Math.cos(b.angle - target) - Math.cos(a.angle - target));
    seeds.push(candidates.shift().seed);
  }
  return seeds;
}

// Reuse the exact flight loop, including gate contacts and motor lag. A missed
// gate cannot turn into an arbitrarily long optimisation trial.
function evaluate(track, laps, policy, wind, seeds) {
  const limit = Math.ceil(timeoutPerLap * laps / DT);
  let passed = 0, finishes = 0, total = 0, closest = Infinity;
  for (const seed of seeds) {
    const sim = new Simulation({ track, laps, wind, seed, policy });
    for (let step = 0; step < limit && sim.status === 'flying'; step++) sim.step();
    passed += sim.passed;
    if (sim.status === 'finished') {
      finishes++;
      total += sim.elapsed;
    }
    for (const margin of sim.clearances) closest = Math.min(closest, margin);
  }
  return {
    policy, finishes, passed,
    time: finishes === seeds.length ? total / seeds.length : null,
    clearance: Number.isFinite(closest) ? closest : null,
  };
}

// Lower sort position wins. A fast crash never beats a finish. Until every
// gate has marginGoal clearance, improve the tightest crossing before speed.
export function compareTrials(a, b, marginGoal = 0.35) {
  const marginA = a.clearance ?? 0, marginB = b.clearance ?? 0;
  return b.finishes - a.finishes || b.passed - a.passed
    || Math.min(marginGoal, marginB) - Math.min(marginGoal, marginA)
    || (a.time ?? 0) - (b.time ?? 0) || marginB - marginA;
}

function* proposals(mean, spread, random) {
  // Each round mixes a greedy candidate, a global sample and symmetric
  // local pairs. Sampling both signs reduces noise with small populations.
  yield bounded(mean);
  yield bounded(parameters((_, low, high) => low + random() * (high - low)));
  for (let pair = 0; pair < (population - 2) / 2; pair++) {
    const delta = parameters(key => spread[key] *
      Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random()));
    for (const sign of [1, -1]) yield bounded(parameters(key => mean[key] + sign * delta[key]));
  }
}

function checkInteger(name, value, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(`${name} must be an integer from ${min} to ${max}`);
  }
}

/**
 * Cross-entropy search over the tracking controller's four gains.
 * Yields plain structured-cloneable snapshots. A consumer can stop between
 * generations by closing the generator or by terminating its worker.
 */
export function* train({
  track = TRACKS[0], wind = 0, seed = 42, laps = 1, generations = 4,
} = {}) {
  const id = typeof track === 'string' ? track : track?.id;
  const course = TRACKS.find(t => t.id === id);
  if (!course) throw new RangeError('Unknown track. Choose ' + TRACKS.map(t => t.id).join(', '));
  if (!Number.isFinite(wind) || wind < 0 || wind > 6) throw new RangeError('Wind must be 0–6 m/s');
  checkInteger('Seed', seed, 0, 0xffffffff);
  checkInteger('Laps', laps, 1, 3);
  checkInteger('Generations', generations, 1, 100);

  const random = randomSource(seed ^ 0x1b873593);
  // An odd step gives distinct 32-bit seeds, including across wrap-around.
  const episodeSeed = i => (seed + Math.imul(i, 0x9e3779b1)) >>> 0;
  const trainSeeds = scenarios(course, wind, episodeSeed);
  // A wider buffer in stronger gusts discourages brittle racing lines.
  const marginGoal = 0.35 + 0.08 * wind;
  const validationWind = wind === 0 ? 0.75 : wind;
  const trials = 4;
  let episodes = 0;
  const measure = policy => {
    episodes += trainSeeds.length;
    return evaluate(course, laps, policy, wind, trainSeeds);
  };
  const baseline = measure({ ...DEFAULT_POLICY });
  let best = baseline;
  // Retain the default as the incumbent while probing slightly faster
  // settings from the first generation, even when the sample is small.
  let mean = parameters((key, _, high) => {
    const base = DEFAULT_POLICY[key];
    return key === 'cruise' || key === 'cornering' ? base + 0.25 * (high - base) : base;
  });
  let spread = parameters((_, low, high) => 0.23 * (high - low));

  for (let generation = 1; generation <= generations; generation++) {
    const batch = [best];
    for (const policy of proposals(mean, spread, random)) batch.push(measure(policy));
    const elites = batch.sort((a, b) => compareTrials(a, b, marginGoal)).slice(0, eliteCount);
    best = elites[0];
    // Update the diagonal Gaussian using elite moments. Smoothing and a
    // small variance floor keep parameters moving after repeated winners.
    const centre = parameters(key =>
      elites.reduce((sum, trial) => sum + trial.policy[key], 0) / eliteCount);
    mean = parameters(key => 0.2 * mean[key] + 0.8 * centre[key]);
    spread = parameters((key, low, high) => {
      const variance = elites.reduce((sum, trial) =>
        sum + (trial.policy[key] - centre[key]) ** 2, 0) / eliteCount;
      return Math.max((high - low) * 0.025, 0.35 * spread[key] + 0.65 * Math.sqrt(variance));
    });

    // Validation uses fresh scenarios and never feeds back into learning.
    // Calm training has no seed variation, so test it in a light breeze.
    const validationSeeds = Array.from({ length: trials }, (_, i) =>
      episodeSeed(weatherPool + trials * (generation - 1) + i));
    const validation = evaluate(course, laps, best.policy, validationWind, validationSeeds);
    episodes += trials;
    yield {
      format: 'slipstream-policy-v1', trackId: course.id, wind, seed, laps,
      generation, generations, episodes, policy: { ...best.policy },
      trainSeeds: [...trainSeeds], validationSeeds, validationWind, trials,
      baselineTime: baseline.time, baselineClearance: baseline.clearance,
      bestTime: best.time, clearance: best.clearance, marginGoal,
      success: validation.finishes / trials,
      validationTime: validation.time, validationClearance: validation.clearance,
      validated: best.time !== null && validation.finishes === trials,
    };
  }
}
