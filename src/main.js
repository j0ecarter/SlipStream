import { DT, Simulation } from './sim/engine.js';
import { TRACKS } from './sim/tracks.js';
import { imitationPilot } from './sim/imitation.js';
import { record, atTime } from './sim/recorder.js';
import { makeWorld } from './world/scene.js';
import { byId as $, clock, instruments } from './ui/instruments.js';
import { setIcons, icon } from './ui/icons.js';
import { chooseTrack, dialog, help, logbook, results } from './ui/dialogs.js';
import { training } from './ui/trainer.js';
import { Sound, controls } from './ui/controls.js';

const config = { track: TRACKS[0], wind: 0, laps: 1, seed: 42 };
const cameras = ['Chase', 'FPV', 'Orbit'];
const sound = new Sound(),
  recordings = new Map();
const panel = $('panel');
let mode = 'Chase',
  phase = 'ready',
  manual = false,
  active = null,
  sim,
  world;
let dirty = true,
  previous,
  accumulator = 0,
  samples = [],
  replay = null,
  latest = null,
  peak = 0;
let toastTimer, imitate;
const input = controls(shortcut);
const invalidate = () => {
  dirty = true;
};
const flying = () => phase === 'flying' || phase === 'replay';
const pilot = () => (manual ? 'Manual' : active?.segments ? 'Imitation' : active ? 'Tuned' : 'Autopilot');
const bestKey = (id, laps, wind, pilot) => [id, laps, wind, pilot].join('/');
const storageKey = 'slipstream.races.v1';
let history = [],
  best = {};
try {
  const stored = JSON.parse(localStorage.getItem(storageKey) || '{}');
  if (Array.isArray(stored.history)) {
    history = stored.history.filter(
      (r) =>
        TRACKS.some((t) => t.id === r.trackId) &&
        ['Manual', 'Tuned', 'Autopilot', 'Imitation'].includes(r.pilot) &&
        Number.isFinite(r.date) &&
        Number.isFinite(r.elapsed) &&
        Number.isFinite(r.wind) &&
        Number.isInteger(r.laps) &&
        Number.isFinite(r.peak) &&
        Array.isArray(r.splits) &&
        r.splits.every(Number.isFinite) &&
        Array.isArray(r.clearances) &&
        r.clearances.length === r.splits.length &&
        r.clearances.every(Number.isFinite) &&
        /^(Hit gate \d+|Ground contact|Outside the flight area|Course complete|Time limit reached)$/.test(
          r.reason,
        ),
    );
    best = stored.best || {};
  }
} catch {
  /* Browsers can restrict file storage. This tab still has a log. */
}

function toast(text) {
  clearTimeout(toastTimer);
  $('toast').textContent = text;
  $('toast').hidden = false;
  toastTimer = setTimeout(() => ($('toast').hidden = true), 2300);
}
function updateBar() {
  const ready = phase === 'ready',
    ended = phase === 'ended',
    r = replay?.run;
  const track = r ? replay.track : config.track;
  const name = r?.pilot || pilot();
  $('track').firstElementChild.textContent = track.name;
  $('track').disabled = !ready;
  $('difficulty').textContent = track.difficulty;
  $('auto').setAttribute('aria-pressed', !manual);
  $('manual').setAttribute('aria-pressed', manual);
  $('auto').querySelector('span').textContent = active?.segments
    ? 'Imitation'
    : active
      ? 'Tuned pilot'
      : 'Autopilot';
  $('laps').textContent = config.laps;
  $('less').disabled = config.laps === 1;
  $('more').disabled = config.laps === 3;
  $('wind').value = config.wind;
  for (const key of ['modeField', 'windField', 'lapField']) $(key).hidden = !ready;
  $('sticks').hidden = !(phase === 'flying' && manual && navigator.maxTouchPoints > 0);
  $('reset').hidden = !!replay || ready;
  $('runInfo').hidden = ready || !!replay;
  $('runInfo').innerHTML =
    '<b>' +
    name +
    '</b> · ' +
    config.wind +
    ' m/s' +
    (ended
      ? ' <button id="review">View results</button>'
      : manual
        ? ' · WASD + arrows'
        : ' · ' + (phase === 'paused' ? 'Paused' : 'Flying'));
  if (ended) $('review').onclick = () => review(latest);
  $('replayControls').hidden = !replay;
  $('status').textContent = {
    ready: 'Ready',
    flying: name,
    paused: 'Paused',
    ended: latest?.complete ? 'Finished' : 'DNF',
    replay: 'Replay',
    scrub: 'Replay paused',
  }[phase];
  document.querySelector('.live').style.background =
    phase === 'paused' || phase === 'scrub'
      ? '#ffc04d'
      : phase === 'ended' && !latest?.complete
        ? '#ff6c48'
        : '#72f6ad';
  const label = {
    ready: 'Start flight',
    flying: 'Pause flight',
    paused: 'Resume',
    ended: 'New flight',
    replay: 'Pause replay',
    scrub: 'Play replay',
  }[phase];
  $('launch').innerHTML =
    icon(flying() ? 'pause' : ended ? 'reset' : 'play') + '<span>' + label + '</span><kbd>Space</kbd>';
  const index = bestKey(track.id, r?.laps || config.laps, r?.wind ?? config.wind, name);
  $('best').textContent = clock(best[index]);
  sound.update(flying(), sim.speed);
  invalidate();
}
function reset() {
  phase = 'ready';
  replay = null;
  samples = [];
  accumulator = 0;
  peak = 0;
  sim = new Simulation({ ...config, policy: !manual && active ? active.policy : undefined });
  imitate = !manual && active?.segments ? imitationPilot(active) : null;
  input.clear();
  $('toast').hidden = true;
  updateBar();
}
function revise(changes) {
  if (phase !== 'ready') return;
  const restore =
    active && Object.keys(changes).some((k) => changes[k] !== config[k] && !(active.segments && k === 'wind'));
  if (restore) active = null;
  Object.assign(config, changes);
  reset();
  if (restore) toast('Conditions changed. Stock pilot restored.');
}
function pause() {
  input.clear();
  if (!flying()) return;
  phase = replay ? 'scrub' : 'paused';
  updateBar();
}
function toggle() {
  if (!world || panel.open) return;
  if (flying()) {
    pause();
    return;
  }
  if (phase === 'ended') {
    reset();
    return;
  }
  if (replay) {
    if (replay.time >= replay.run.elapsed) replay.time = 0;
    phase = 'replay';
  } else {
    if (phase === 'ready') {
      record(samples, sim);
      if (manual) toast('WASD to move · Arrows to climb and turn');
    }
    phase = 'flying';
  }
  previous = performance.now();
  sound.cue(475);
  updateBar();
}
function finish() {
  phase = 'ended';
  input.clear();
  const complete = sim.status === 'finished',
    date = Date.now();
  latest = {
    date,
    trackId: config.track.id,
    laps: config.laps,
    wind: config.wind,
    pilot: pilot(),
    peak,
    elapsed: sim.elapsed,
    complete,
    reason: sim.reason,
    splits: sim.splits.slice(),
    clearances: sim.clearances.slice(),
  };
  const key = bestKey(latest.trackId, latest.laps, latest.wind, latest.pilot);
  if (complete && !(best[key] <= sim.elapsed)) best[key] = sim.elapsed;
  recordings.set(date, samples);
  if (recordings.size > 10) recordings.delete(recordings.keys().next().value);
  history = [latest, ...history].slice(0, 30);
  try {
    localStorage.setItem(storageKey, JSON.stringify({ history, best }));
  } catch {}
  sound.cue(complete ? 1080 : 135);
  updateBar();
  review(latest);
}
function review(run) {
  results(run, recordings.get(run.date), startReplay, reset);
}
function startReplay(run, frames) {
  const track = TRACKS.find((t) => t.id === run.trackId);
  replay = { run, frames, track, time: 0 };
  $('scrub').max = run.elapsed;
  $('scrub').value = 0;
  phase = 'replay';
  previous = performance.now();
  updateBar();
}
function setCamera(next) {
  mode = next;
  for (const btn of document.querySelectorAll('[data-view]'))
    btn.setAttribute('aria-pressed', btn.dataset.view === mode);
  if (mode === 'Orbit') toast('Drag to orbit · Scroll to zoom');
  invalidate();
}
function shortcut(code) {
  if (!world) return false;
  switch (code) {
    case 'KeyR':
      reset();
      break;
    case 'Space':
      toggle();
      break;
    case 'KeyC':
      setCamera(cameras[(cameras.indexOf(mode) + 1) % cameras.length]);
      break;
    case 'KeyF':
      fullscreen();
      break;
    case 'Escape':
      pause();
      break;
    case 'Slash':
      pause();
      help();
      break;
    default:
      return false;
  }
  return true;
}
async function fullscreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    toast('Full screen is unavailable in this window.');
  }
}
function backToGrid(action) {
  if (phase === 'paused' || replay) {
    dialog(
      'Return to the start?',
      '<p>' +
        (replay ? 'This will close the replay.' : 'This will end your current flight without saving it.') +
        '</p><div class="buttons"><button class="secondary" id="cancel">Cancel</button><button class="primary" id="confirm">Return to start</button></div>',
    );
    $('cancel').onclick = () => panel.close();
    $('confirm').onclick = () => {
      panel.close();
      reset();
      action();
    };
  } else action();
}
function bind() {
  $('launch').disabled = false;
  $('launch').onclick = toggle;
  $('reset').onclick = reset;
  $('less').onclick = () => revise({ laps: Math.max(1, config.laps - 1) });
  $('more').onclick = () => revise({ laps: Math.min(3, config.laps + 1) });
  $('wind').onchange = (e) => {
    revise({ wind: Number(e.target.value) });
    e.target.blur();
  };
  $('track').onclick = () => chooseTrack(config.track, (track) => revise({ track }));
  $('manual').onclick = () => {
    manual = true;
    reset();
  };
  $('auto').onclick = () => {
    manual = false;
    reset();
  };
  $('keys').onclick = () => {
    pause();
    help();
  };
  $('train').onclick = () => {
    pause();
    backToGrid(() =>
      training(config, active, (profile) => {
        active = profile;
        manual = false;
        reset();
        toast(profile ? pilot() + ' pilot ready' : 'Stock pilot restored');
      }),
    );
  };
  $('logs').onclick = () => {
    pause();
    backToGrid(() => logbook(history, recordings, review));
  };
  $('fly').onclick = () => {
    if (phase === 'ready') {
      chooseTrack(config.track, (track) => revise({ track }));
      return;
    } else if (phase === 'ended') review(latest);
    else toggle();
  };
  $('scrub').oninput = (e) => {
    pause();
    replay.time = Number(e.target.value);
    invalidate();
  };
  $('scrub').onchange = (e) => e.target.blur();
  $('leaveReplay').onclick = reset;
  $('full').onclick = fullscreen;
  if (!document.fullscreenEnabled) $('full').hidden = true;
  document.addEventListener('fullscreenchange', () => {
    const full = !!document.fullscreenElement;
    $('full').innerHTML = icon(full ? 'shrink' : 'expand', 20);
    $('full').setAttribute('aria-label', ($('full').title = full ? 'Exit full screen' : 'Full screen'));
    invalidate();
  });
  $('sound').onclick = () => {
    try {
      sound.toggle();
      $('sound').innerHTML = icon(sound.enabled ? 'audio' : 'mute', 20);
      $('sound').setAttribute('aria-label', ($('sound').title = sound.enabled ? 'Mute sound' : 'Enable sound'));
      $('sound').setAttribute('aria-pressed', sound.enabled);
      sound.update(flying(), sim.speed);
    } catch {
      toast('Audio unavailable in this browser.');
    }
  };
  panel.addEventListener('click', (e) => {
    if (e.target === panel) panel.close();
  });
  for (const btn of document.querySelectorAll('[data-view]')) btn.onclick = () => setCamera(btn.dataset.view);
  document.addEventListener('click', (e) => {
    if (e.detail > 0) e.target.closest('button')?.blur();
  });
  window.addEventListener('blur', pause);
  window.addEventListener('resize', invalidate);
  new ResizeObserver(invalidate).observe($('view'));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pause();
  });
  $('sim').addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    pause();
    toast('Graphics interrupted. Flight paused.');
  });
  $('sim').addEventListener('webglcontextrestored', invalidate);
}

function advance(seconds) {
  if (phase === 'flying') {
    accumulator += seconds;
    const sticks = manual ? input.command() : null;
    while (accumulator >= DT && phase === 'flying') {
      const cmd = sticks || (imitate ? imitate(sim) : sim.autoAction()),
        passed = sim.passed;
      sim.step(cmd);
      accumulator -= DT;
      peak = Math.max(peak, sim.speed * 3.6);
      if (sim.elapsed >= 180 * sim.laps && sim.status === 'flying') sim.crash('Time limit reached');
      record(samples, sim, cmd);
      if (sim.status !== 'flying') finish();
      else if (sim.passed !== passed) sound.cue(710);
    }
  } else if (phase === 'replay') {
    replay.time = Math.min(replay.time + seconds, replay.run.elapsed);
    if (replay.time >= replay.run.elapsed) pause();
  }
}

function draw() {
  const frame = replay
    ? { ...atTime(replay.frames, replay.time), track: replay.track, laps: replay.run.laps }
    : sim;
  if (replay) $('scrub').value = replay.time;
  const pin = world.draw(frame, mode);
  instruments(frame, pin, mode, phase !== 'ready' && phase !== 'ended');
  sound.update(flying(), frame.speed);
  dirty = false;
}
function loop(now) {
  const delta = Math.min(0.125, Math.max(0, (now - previous) / 1000));
  previous = now;
  if (flying()) {
    advance(delta);
    dirty = true;
  }
  if (dirty) draw();
  requestAnimationFrame(loop);
}

setIcons();
try {
  world = makeWorld($('sim'), invalidate);
  reset();
  draw();
  bind();
  $('loading').hidden = true;
  previous = performance.now();
  requestAnimationFrame(loop);
} catch (error) {
  console.error(error);
  $('loading').textContent =
    'Unable to start 3D graphics. Open this file in an up-to-date browser with WebGL 2 and hardware acceleration enabled. ' +
    error.message;
}
