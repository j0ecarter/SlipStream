import { raceLine, wrap } from '../sim/controller.js';

export const byId = (id) => document.getElementById(id);
export const pad = (n) => String(n).padStart(2, '0');
export function clock(t) {
  if (!Number.isFinite(t)) return '--:--.---';
  const ms = Math.round(t * 1000);
  return (
    pad(Math.floor(ms / 60000)) + ':' + pad(Math.floor(ms / 1000) % 60) + '.' + String(ms % 1000).padStart(3, '0')
  );
}

const routes = new WeakMap();
function routeFor(track) {
  if (!routes.has(track)) {
    const path = raceLine(track);
    const x = path.map((p) => p.x),
      z = path.map((p) => p.z);
    const west = Math.min(...x),
      east = Math.max(...x),
      north = Math.min(...z),
      south = Math.max(...z);
    const scale = Math.min(193 / (east - west), 134 / (south - north));
    const point = (p) => [117 + (p.x - (west + east) / 2) * scale, 86 + (p.z - (north + south) / 2) * scale];
    routes.set(track, { point, line: path.map(point) });
  }
  return routes.get(track);
}

export function mapTrack(canvas, track, frame) {
  const ctx = canvas.getContext('2d'),
    { point, line } = routeFor(track);
  ctx.setTransform(canvas.width / 234, 0, 0, canvas.height / 172, 0, 0);
  ctx.clearRect(0, 0, 234, 172);
  const ink = frame ? 'white' : '#515d6b';
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (const p of line) ctx.lineTo(...p);
  ctx.closePath();
  ctx.strokeStyle = frame ? '#16243362' : '#d2d4da';
  ctx.lineWidth = 8;
  ctx.stroke();
  ctx.strokeStyle = ink;
  ctx.lineWidth = 3.2;
  ctx.stroke();
  for (const [i, g] of track.gates.entries()) {
    const active = frame && i === frame.passed % track.gates.length;
    ctx.beginPath();
    ctx.arc(...point(g.center), active ? 6.3 : 4.2, 0, Math.PI * 2);
    ctx.fillStyle = active ? '#ff521a' : frame ? '#3c495c' : 'white';
    ctx.fill();
    ctx.strokeStyle = ink;
    ctx.lineWidth = 2.2;
    ctx.stroke();
  }
  if (!frame) return;
  const [x, y] = point(frame.pos);
  ctx.save();
  ctx.translate(Math.max(12, Math.min(222, x)), Math.max(12, Math.min(160, y)));
  ctx.rotate(frame.heading);
  ctx.beginPath();
  ctx.moveTo(0, -12);
  ctx.lineTo(9, 9);
  ctx.lineTo(0, 5);
  ctx.lineTo(-9, 9);
  ctx.closePath();
  ctx.fillStyle = '#ff521a';
  ctx.fill();
  ctx.strokeStyle = 'white';
  ctx.lineWidth = 2.6;
  ctx.stroke();
  ctx.restore();
}

export function instruments(frame, pin, view, running) {
  const { pos, track, heading, passed, laps } = frame,
    n = track.gates.length;
  const index = passed % n,
    gate = track.gates[index];
  const set = (key, v) => {
    const node = byId(key);
    if (node.textContent !== v) node.textContent = v;
  };
  set('lap', Math.min(Math.floor(passed / n) + 1, laps) + ' / ' + laps);
  set('gate', pad(passed === n * laps ? n : index + 1) + ' / ' + pad(n));
  set('speed', (frame.speed * 3.6).toFixed(1));
  set('altitude', pos.y.toFixed(1));
  const time = clock(frame.elapsed);
  if (byId('time').textContent !== time)
    byId('time').innerHTML = time.slice(0, 5) + '<span>' + time.slice(5) + '</span>';
  mapTrack(byId('map'), track, frame);
  const marker = byId('marker'),
    cue = byId('headingCue');
  marker.hidden = cue.hidden = true;
  if (!running || passed === n * laps) return;
  const delta = gate.center.clone().sub(pos);
  const angle = wrap(Math.atan2(delta.x, -delta.z) - heading);
  const wrongSide = delta.dot(gate.normal) < -0.1;
  if (wrongSide && view !== 'Orbit') {
    cue.textContent = 'Return to the entry side of gate ' + pad(index + 1);
    cue.hidden = false;
  } else if (pin.visible && pin.y > 45 && delta.length() > 3.5) {
    marker.hidden = false;
    marker.style.left = pin.x + 'px';
    marker.style.top = pin.y + 'px';
    set('distance', Math.round(delta.length()) + ' m');
  } else if (!pin.visible && view !== 'Orbit' && delta.length() > 3.5) {
    cue.hidden = false;
    const dir = Math.abs(angle) > 0.45 ? (angle > 0 ? '→' : '←') : delta.y > 0 ? '↑' : '↓';
    cue.textContent = dir + '  Gate ' + pad(index + 1) + '  ·  ' + Math.round(delta.length()) + ' m';
  }
}
