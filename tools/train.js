import { parseArgs } from 'node:util';
import { writeFile } from 'node:fs/promises';
import { train } from '../src/sim/training.js';
import { TRACKS } from '../src/sim/tracks.js';

const usage = `Usage: node tools/train.js [options]

  --track ID       ${TRACKS.map(t => t.id).join(', ')} (default ${TRACKS[0].id})
  --wind MPS       Wind speed from 0 to 6 (default 0)
  --seed N         Unsigned 32-bit integer (default 42)
  --laps N         1 to 3 (default 1)
  --generations N  1 to 100 (default 4)
  --out PATH       Save result to a new file (default stdout)
  --help           Show usage`;

function seconds(time) {
  return time == null ? 'incomplete' : time.toFixed(3) + ' s';
}

async function main() {
  const { values } = parseArgs({
    options: {
      track: { type: 'string' }, wind: { type: 'string' }, seed: { type: 'string' },
      generations: { type: 'string' }, laps: { type: 'string' }, out: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) return console.log(usage);
  const { out, track, ...numbers } = values;
  const options = { track };
  for (const [name, input] of Object.entries(numbers)) {
    if (!input.trim()) throw new Error('Missing value for --' + name);
    options[name] = Number(input);
  }
  let result;
  for (result of train(options)) {
    const { generation, generations, baselineTime, bestTime, episodes, success, trials } = result;
    if (generation === 1) console.error('Baseline ' + seconds(baselineTime));
    console.error(`Round ${generation}/${generations}  |  ${episodes} flights  |  best ${seconds(bestTime)}  |  validation ${success * trials}/${trials}`);
  }
  if (!result.validated) console.error('Warning: some flights failed. This pilot needs further tuning.');
  const json = JSON.stringify(result, null, 2) + '\n';
  if (out === undefined) process.stdout.write(json);
  else {
    await writeFile(out, json, { flag: 'wx' });
    console.error('Saved ' + out);
  }
}

main().catch(error => {
  console.error('Training error: ' + error.message);
  process.exitCode = 1;
});
