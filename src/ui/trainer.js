import { byId as $, clock } from './instruments.js';
import { dialog, download, stats } from './dialogs.js';
import { icon } from './icons.js';
import { train } from '../sim/training.js';
import { readDemonstration } from '../sim/imitation.js';
import { DEFAULT_POLICY, flightPolicy } from '../sim/controller.js';

const pretty = (n) => (n === null ? 'DNF' : n.toFixed(3) + ' s');
const units = {
  cruise: 'Cruise speed (m/s)',
  cornering: 'Turn acceleration (m/s²)',
  lookahead: 'Lookahead (s)',
  response: 'Correction gain (1/s)',
};
function describe(profile) {
  const gain = profile.baselineTime - profile.bestTime;
  const delta = profile.bestTime !== null && gain > 0 ? ' · ' + gain.toFixed(2) + ' s faster' : '';
  return (
    stats([
      ['Baseline', pretty(profile.baselineTime)],
      ['Candidate', pretty(profile.bestTime)],
      ['Validation', Math.round(profile.trials * profile.success) + ' / ' + profile.trials],
    ]) +
    '<p>Training mean' +
    delta +
    '. Validation used ' +
    profile.trials +
    ' fresh seeds at ' +
    profile.validationWind +
    ' m/s. ' +
    (profile.validated
      ? 'Mean finish ' +
        clock(profile.validationTime) +
        ', minimum clearance ' +
        profile.validationClearance.toFixed(2) +
        ' m.'
      : 'Some flights failed. Try more generations.') +
    '</p>'
  );
}
function parameters(policy) {
  return (
    '<details><summary>Controller parameters</summary><table><thead><tr><th>Setting</th><th>Stock</th><th>Candidate</th></tr></thead><tbody>' +
    Object.keys(DEFAULT_POLICY)
      .map(
        (k) =>
          '<tr><td>' +
          units[k] +
          '</td><td>' +
          DEFAULT_POLICY[k] +
          '</td><td>' +
          policy[k].toFixed(3) +
          '</td></tr>',
      )
      .join('') +
    '</tbody></table></details>'
  );
}
export function training(config, active, apply) {
  const { track, laps, wind, seed } = config;
  dialog(
    'Train the autopilot',
    '<div class="summary">' +
      track.name +
      ' · ' +
      laps +
      (laps === 1 ? ' lap' : ' laps') +
      ' · ' +
      wind +
      ' m/s</div>' +
      '<p>Each generation flies new controller settings against the same conditions. The search favours clean finishes, gate clearance and then faster times. Four fresh wind seeds test the winner.</p>' +
      '<div class="row"><label for="generations">Generations</label><select id="generations"><option value="4">4 · Quick</option><option value="10">10 · Standard</option><option value="24">24 · Extended</option></select></div>' +
      '<div id="trainingProgress" hidden><div id="trainingStage" class="eyebrow"></div><progress id="bar"></progress></div>' +
      '<div id="report"></div><p id="trainFeedback" role="status"></p>' +
      '<div class="buttons"><input id="policyFile" type="file" accept=".json" hidden><button id="load" class="secondary">Import JSON</button><button id="runTraining" class="primary">' +
      icon('training') +
      'Start training</button></div>' +
      '<div class="buttons" id="applyButtons" hidden><button id="export" class="secondary">' +
      icon('download') +
      'Export JSON</button><button id="use" class="primary">Use pilot</button></div>' +
      (active
        ? '<div class="row"><span>Custom pilot active</span><button id="stock">Restore stock pilot</button></div>'
        : ''),
  );
  let worker,
    url,
    candidate = active;
  function render(profile) {
    $('report').innerHTML = profile.segments
      ? '<div class="stats"><div><span class="eyebrow">Model</span><b>Imitation</b></div><div><span class="eyebrow">States</span><b>' +
        profile.segments.flat().length +
        '</b></div><div><span class="eyebrow">Control</span><b>30 Hz</b></div></div>'
      : (profile.format === 'slipstream-policy-v1' ? describe(profile) : '') + parameters(profile.policy);
    $('applyButtons').hidden = false;
    $('use').disabled = profile.validated === false;
  }
  if (active) render(active);
  function stop() {
    if (worker) worker.terminate();
    if (url) URL.revokeObjectURL(url);
    worker = null;
    url = null;
    if ($('runTraining')) {
      $('generations').disabled = $('load').disabled = false;
      $('runTraining').innerHTML = icon('training') + 'Start training';
    }
  }
  $('panel').addEventListener('close', stop, { once: true });
  $('runTraining').onclick = () => {
    if (worker) {
      stop();
      $('trainingStage').textContent = 'Training stopped';
      return;
    }
    $('applyButtons').hidden = true;
    $('trainingProgress').hidden = false;
    $('report').innerHTML = '';
    $('trainFeedback').textContent = '';
    $('trainingStage').textContent = 'Flying the first generation…';
    const generations = Number($('generations').value);
    $('bar').max = generations;
    $('bar').value = 0;
    $('generations').disabled = $('load').disabled = true;
    $('runTraining').textContent = 'Stop training';
    const fail = (message) => {
      stop();
      $('trainingStage').textContent = 'Training paused';
      $('trainFeedback').textContent = message;
    };
    const options = { track: track.id, laps, wind, seed, generations };
    const progress = (result) => {
      candidate = result;
      $('bar').value = result.generation;
      $('trainingStage').textContent =
        'Generation ' + result.generation + ' / ' + generations + ' · ' + result.episodes + ' flights';
      $('report').innerHTML = describe(result);
    };
    const complete = () => {
      stop();
      render(candidate);
    };
    // Local files in some browsers can't start a blob worker. Yield between
    // generations there so training and cancellation still work offline.
    function localTraining() {
      worker?.terminate();
      const rounds = train(options);
      const job = { terminate: () => rounds.return() };
      worker = job;
      function advance() {
        if (worker !== job || !$('panel').open) return;
        try {
          const round = rounds.next();
          if (round.done) {
            complete();
            return;
          }
          progress(round.value);
          setTimeout(advance, 10);
        } catch (err) {
          fail(err.message);
        }
      }
      setTimeout(advance, 10);
    }
    try {
      const blob = new Blob([TRAINING_SOURCE], { type: 'text/javascript' });
      url = URL.createObjectURL(blob);
      const background = new Worker(url);
      worker = background;
      background.onerror = (event) => {
        event.preventDefault();
        if (worker === background) localTraining();
      };
      background.onmessage = ({ data }) => {
        if (worker !== background || !$('panel').open) return;
        if (data.error) fail(data.error);
        else if (data.done) complete();
        else progress(data.result);
      };
      background.postMessage(options);
    } catch {
      localTraining();
    }
  };
  $('load').onclick = () => $('policyFile').click();
  $('policyFile').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    e.target.value = '';
    try {
      if (file.size > 2000000) throw Error('Choose a controller or demonstration file under 2 MB.');
      const data = JSON.parse(await file.text());
      if ($('policyFile') !== e.target || worker || !$('panel').open) return;
      if (data?.segments) {
        candidate = readDemonstration(data, track, laps);
        $('trainingProgress').hidden = true;
        $('trainFeedback').textContent = 'Python demonstration loaded. Select Use pilot to fly this model.';
        render(candidate);
        return;
      }
      if (!data?.policy || !Object.keys(DEFAULT_POLICY).every((k) => Object.hasOwn(data.policy, k)))
        throw Error('Choose a Slipstream controller export with all four parameters.');
      const policy = flightPolicy(data.policy);
      candidate = { trackId: track.id, laps, wind, policy };
      $('trainingProgress').hidden = true;
      $('trainFeedback').textContent = 'Imported parameters. This pilot has not been validated in this session.';
      render(candidate);
    } catch (err) {
      if ($('trainFeedback')) $('trainFeedback').textContent = 'Import failed. ' + err.message;
    }
  };
  $('export').onclick = () =>
    download('pilot-' + track.id + '.json', JSON.stringify(candidate, null, 2), 'application/json');
  $('use').onclick = () => {
    $('panel').close();
    apply(candidate);
  };
  if (active)
    $('stock').onclick = () => {
      $('panel').close();
      apply(null);
    };
}
