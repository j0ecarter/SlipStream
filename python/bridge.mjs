// Private, line-delimited JSON protocol. One simulator lives in each Python context.
import { createInterface } from 'node:readline';
import { Simulation, DT } from '../src/sim/engine.js';
import { TRACKS } from '../src/sim/tracks.js';

let sim, repeat, limit;
const controls = ['pitch', 'roll', 'yaw', 'climb'];

function start({ track, seed, wind, laps, actionRepeat, maxSeconds, policy }) {
  const course = TRACKS.find(item => item.id === track);
  if (!course) throw new Error('Unknown track. Choose ' + TRACKS.map(t => t.id).join(', '));
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff)
    throw new Error('seed must be an unsigned 32-bit integer');
  if (!Number.isFinite(wind) || wind < 0 || wind > 6)
    throw new Error('wind must be in [0, 6] m/s');
  if (!Number.isSafeInteger(laps) || laps < 1)
    throw new Error('laps must be a positive integer');
  if (!Number.isInteger(actionRepeat) || actionRepeat < 1 || actionRepeat > 120)
    throw new Error('repeat must be an integer in [1, 120]');
  if (!Number.isFinite(maxSeconds) || maxSeconds <= 0 ||
      maxSeconds / DT > Number.MAX_SAFE_INTEGER)
    throw new Error('max_seconds must specify a finite positive duration');
  sim = new Simulation({ track: course, seed, wind, laps, policy });
  // A duration expressed as 23/120, for example, divides to a value just
  // above 23 in floating point. Avoid an unintended extra tick.
  const ticks = maxSeconds / DT;
  limit = Math.max(1, Math.ceil(ticks - Number.EPSILON * ticks));
  repeat = actionRepeat;
  return snapshot(0);
}

function snapshot(reward) {
  const terminated = sim.status !== 'flying';
  const truncated = !terminated && sim.tick >= limit;
  return {
    observation: sim.observe(), reward, terminated, truncated,
    info: {
      status: truncated ? 'timeout' : sim.status,
      reason: truncated ? 'Time limit reached' : sim.reason,
      elapsed: sim.elapsed, speed: sim.speed, passed: sim.passed,
      total_gates: sim.laps * sim.track.gates.length, splits: sim.splits,
      clearances: sim.clearances, ticks: sim.tick, dt: DT,
    },
  };
}

function handle(message) {
  if (message.op === 'reset') return start(message);
  if (!sim || sim.status !== 'flying' || sim.tick >= limit)
    throw new Error('Call reset() before taking another step');
  if (message.op === 'expert') {
    const action = sim.autoAction();
    return controls.map(key => action[key]);
  }
  let command;
  if (message.op === 'step') {
    const { action } = message;
    if (!Array.isArray(action) || action.length !== controls.length ||
        !action.every(v => Number.isFinite(v) && Math.abs(v) <= 1))
      throw new Error('Expected four action values in [-1, 1]');
    command = Object.fromEntries(controls.map((key, i) => [key, action[i]]));
  } else if (message.op !== 'step_expert') {
    throw new Error('Unknown simulator operation');
  }
  let reward = 0;
  const stop = Math.min(sim.tick + repeat, limit);
  while (sim.tick < stop && sim.status === 'flying') {
    sim.step(command); // undefined requests a fresh expert command on each tick
    reward += sim.reward;
  }
  return snapshot(reward);
}

const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
for await (const line of lines) {
  try {
    const result = handle(JSON.parse(line));
    process.stdout.write(JSON.stringify({ result }) + '\n');
  } catch (error) {
    process.stdout.write(JSON.stringify({ error: error.message }) + '\n');
  }
}
