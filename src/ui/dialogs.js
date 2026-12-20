import { TRACKS } from '../sim/tracks.js';
import { csv } from '../sim/recorder.js';
import { byId as $, clock, mapTrack, pad } from './instruments.js';
import { icon } from './icons.js';

export function download(name, data, mime) {
  const link = document.createElement('a'),
    url = URL.createObjectURL(new Blob([data], { type: mime }));
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 15000);
}
export function dialog(title, html) {
  $('content').innerHTML =
    '<div class="dialogHead"><h2 id="title">' +
    title +
    '</h2><button id="close" aria-label="Close">' +
    icon('x', 20) +
    '</button></div>' +
    html;
  $('close').onclick = () => $('panel').close();
  if (!$('panel').open) $('panel').showModal();
  $('panel').scrollTop = 0;
}
export function help() {
  const pairs = [
    ['Move forward / back', 'W', 'S'],
    ['Strafe left / right', 'A', 'D'],
    ['Turn left / right', '← or Q', '→ or E'],
    ['Climb / descend', '↑', '↓'],
    ['Full speed', 'Shift'],
    ['Start / pause / resume', 'Space'],
    ['Cycle camera', 'C'],
    ['Reset to start', 'R'],
    ['Full screen', 'F'],
  ];
  dialog(
    'Flight controls',
    '<p>Fly through the orange gates in order. The aircraft starts in a hover. Release the sticks to brake and level out. Wind can still push you off course.</p>' +
      pairs
        .map(
          ([label, ...keys]) =>
            '<div class="row keyRow"><span>' +
            label +
            '</span><span>' +
            keys.map((k) => '<kbd>' + k + '</kbd>').join('') +
            '</span></div>',
        )
        .join('') +
      '<details><summary>Gamepad and touch</summary><p>Use a standard gamepad or the two on-screen sticks on touch devices. The left stick turns and adjusts altitude. The right stick moves horizontally. Hold the right bumper on a gamepad for full speed. Press a controller button to wake it.</p></details>' +
      '<details><summary>Camera and race rules</summary><p>Drag in Orbit to look around and scroll to zoom. FPV follows the drone’s attitude. Chase keeps the horizon level.</p><p>Cross each gate from the entry side. The last gate ends a lap. Further laps include the turn back to gate 1. Ground, frame and boundary hits end the flight. Each flight allows three minutes per lap. The altitude limit is 25 m.</p></details>' +
      '<div class="buttons"><button id="gotIt" class="primary">Got it</button></div>',
  );
  $('gotIt').onclick = () => $('panel').close();
}
export function chooseTrack(track, select) {
  dialog(
    'Choose a course',
    TRACKS.map(
      (t) =>
        '<button class="menuItem ' +
        (t === track ? 'selected' : '') +
        '" id="course-' +
        t.id +
        '"><canvas width="234" height="172"></canvas>' +
        '<div><h3>' +
        t.name +
        '</h3><p>' +
        t.difficulty +
        ' · ' +
        t.gates.length +
        ' gates · ' +
        Math.max(...t.gates.map((g) => g.center.y)) +
        ' m peak</p></div>' +
        icon(t === track ? 'check' : 'next') +
        '</button>',
    ).join(''),
  );
  for (const t of TRACKS) {
    const row = $('course-' + t.id);
    mapTrack(row.querySelector('canvas'), t);
    row.onclick = () => {
      $('panel').close();
      select(t);
    };
  }
}
export function stats(entries) {
  return (
    '<div class="stats">' +
    entries
      .map(([label, value]) => '<div><span class="eyebrow">' + label + '</span><b>' + value + '</b></div>')
      .join('') +
    '</div>'
  );
}
const flightTitle = (r) => TRACKS.find((t) => t.id === r.trackId).name + ' · ' + r.pilot;
const conditions = (r) => r.laps + (r.laps === 1 ? ' lap' : ' laps') + ' · ' + r.wind + ' m/s';
const shortTime = (t) =>
  new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

function plot(samples) {
  const ctx = $('trace').getContext('2d');
  const duration = samples.at(-1).elapsed,
    peak = Math.max(10, ...samples.map((f) => f.speed * 3.6));
  ctx.scale(2, 2);
  ctx.font = '11px Arial';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#646c78';
  for (const i of [0, 0.5, 1]) {
    const y = 96 - 81 * i;
    ctx.fillText(String(Math.round(peak * i)), 1, y);
    ctx.fillStyle = '#e2e5e8';
    ctx.fillRect(26, y, 452, 1);
    ctx.fillStyle = '#646c78';
  }
  ctx.fillText('0 s', 26, 110);
  ctx.textAlign = 'right';
  ctx.fillText(duration.toFixed(2) + ' s', 477, 110);
  ctx.beginPath();
  for (const s of samples) ctx.lineTo(26 + (450 * s.elapsed) / duration, 96 - (81 * (s.speed * 3.6)) / peak);
  ctx.strokeStyle = '#f54d18';
  ctx.lineWidth = 2;
  ctx.stroke();
}
export function results(run, samples, startReplay, reset) {
  const n = TRACKS.find((t) => t.id === run.trackId).gates.length;
  const rows = run.splits.map(
    (t, i) =>
      '<tr><td>' +
      (Math.floor(i / n) + 1) +
      ' · ' +
      pad((i % n) + 1) +
      '</td><td>' +
      clock(t) +
      '</td><td>' +
      (t - (run.splits[i - 1] || 0)).toFixed(3) +
      ' s</td><td>' +
      run.clearances[i].toFixed(2) +
      ' m</td></tr>',
  );
  dialog(
    run.complete ? 'Flight complete' : run.reason,
    '<div class="summary">' +
      flightTitle(run) +
      '</div><p>' +
      conditions(run) +
      ' · ' +
      shortTime(run.date) +
      '</p>' +
      stats([
        ['Time', clock(run.elapsed)],
        ['Gates', run.splits.length + ' / ' + n * run.laps],
        ['Top speed', run.peak.toFixed(1) + ' km/h'],
      ]) +
      (samples
        ? '<div class="eyebrow">Speed · km/h</div><canvas id="trace" width="960" height="240"></canvas>'
        : '') +
      (rows.length
        ? '<details><summary>Gate splits and clearance</summary><table><thead><tr><th>Lap · Gate</th><th>Time</th><th>Sector</th><th>Margin</th></tr></thead><tbody>' +
          rows.join('') +
          '</tbody></table></details>'
        : '') +
      '<div class="buttons">' +
      (samples
        ? '<button id="csv" class="secondary">' +
          icon('download', 16) +
          'CSV</button><button class="secondary" id="replay">' +
          icon('play', 15) +
          'Replay</button>'
        : '') +
      '<button class="primary" id="nextFlight">New flight</button></div>',
  );
  if (samples) {
    plot(samples);
    $('csv').onclick = () =>
      download('slipstream-' + run.trackId + '-' + run.date + '.csv', csv(samples), 'text/csv');
    $('replay').onclick = () => {
      $('panel').close();
      startReplay(run, samples);
    };
  }
  $('nextFlight').onclick = () => {
    $('panel').close();
    reset();
  };
}
export function logbook(history, recordings, review) {
  const last = history.slice(0, 30);
  const rows = last.map(
    (r, i) =>
      '<button class="historyBtn row" data-run="' +
      i +
      '"><div><h3>' +
      flightTitle(r) +
      '</h3><p>' +
      shortTime(r.date) +
      ' · ' +
      conditions(r) +
      '</p></div><div><b>' +
      (r.complete ? clock(r.elapsed) : 'DNF') +
      '</b><p>' +
      (recordings.has(r.date) ? 'Replay' : 'Splits') +
      '</p></div>' +
      icon('next', 16) +
      '</button>',
  );
  dialog(
    'Flight log',
    last.length
      ? '<p>Recent flights on this device. Replays and CSV downloads are available for the last ten flights in this tab.</p><div id="history">' +
          rows.join('') +
          '</div>'
      : '<p>Start a flight to record it here. Open a completed or crashed flight to review its speed, gate splits and replay.</p>',
  );
  for (const el of document.querySelectorAll('[data-run]'))
    el.onclick = () => review(last[Number(el.dataset.run)]);
}
