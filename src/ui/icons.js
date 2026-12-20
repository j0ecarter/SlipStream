// Small single-stroke icons follow the same 24 px grid as the instrument labels.
const paths = {
  flight: 'M3 11 21 3l-8 18-2.6-7.4Z M10.4 13.6 21 3',
  training: 'M3 12h4l3-9 4 18 3-9h4',
  log: 'M4 3h14a2 2 0 0 1 2 2v16H6a2 2 0 0 1-2-2Zm16 14H6a2 2 0 0 0-2 2M9 7h6m-6 4h4',
  audio: 'M3 9h4l5-5v16l-5-5H3zM16 8q4 4 0 8M19 5q7 7 0 14',
  mute: 'M3 9h4l5-5v16l-5-5H3zM16 9l6 6m0-6-6 6',
  expand: 'M4 9V4h5m6 0h5v5m0 6v5h-5M9 20H4v-5',
  shrink: 'M9 4v5H4m11-5v5h5m0 6h-5v5M9 20v-5H4',
  keyboard:
    'M3 5h18a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1ZM6 9h.1M10 9h.1M14 9h.1M18 9h.1M6 12h.1M10 12h.1M14 12h.1M18 12h.1M8 15h8',
  map: 'M3 5l6-2 6 2 6-2v16l-6 2-6-2-6 2zM9 3v16M15 5v16',
  down: 'm6 9 6 6 6-6',
  next: 'm9 6 6 6-6 6',
  x: 'M6 6l12 12M6 18 18 6',
  wind: 'M2 8h10a3 3 0 1 0-3-3M2 12h17a2.5 2.5 0 1 0-2.5-2.5M4 16h10a2.5 2.5 0 1 1-2.5 2.5',
  auto: 'M9 3h6m-3 0v4M5 7h14q2 0 2 2v9q0 2-2 2H5q-2 0-2-2V9q0-2 2-2ZM8 12v3m8-3v3M1 12v4m22-4v4',
  manual: 'M8 6h8q4 0 5 5l1 6q0 4-4 1l-2.5-2h-7L6 18q-4 3-4-1l1-6q1-5 5-5ZM6 11h4m-2 2V9m7 3h.1M18 10h.1',
  laps: 'M3 20V4q4-2 9 0t9 0v10q-4 2-9 0t-9 0',
  reset: 'M3 11a9 9 0 1 1 2 7M3 4v7h7',
  minus: 'M5 12h14',
  plus: 'M5 12h14M12 5v14',
  speed: 'M3 18a10 10 0 1 1 18 0ZM12 15l5-6',
  height: 'M12 17V3m-5 5 5-5 5 5M4 21h16',
  timer: 'M20 14a8 8 0 1 1-16 0 8 8 0 0 1 16 0ZM10 2h4M12 2v4m0 8 3-4m3-2 2-2',
  trophy: 'M7 3h10v7a5 5 0 1 1-10 0ZM7 5H3q0 7 4 7m10-7h4q0 7-4 7m-5 3v5m-4 1h8',
  camera: 'M3 6h12v12H3zM15 10l6-3v10l-6-3z',
  download: 'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5',
  play: 'M6 4v16l13-8Z',
  pause: 'M6 5h4v14H6zM14 5h4v14h-4z',
  stop: 'M5 5h14v14H5Z',
  check: 'm4 12 5 5L20 6',
  arrow: 'M3 12h18m-7-7 7 7-7 7',
  target: 'M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0ZM12 1v6m0 10v6M1 12h6m10 0h6',
};
export function icon(key, size = 18) {
  const fill = ['play', 'pause', 'stop'].includes(key) ? 'currentColor' : 'none';
  return (
    '<svg aria-hidden="true" width="' +
    size +
    '" height="' +
    size +
    '" viewBox="0 0 24 24" fill="' +
    fill +
    '" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="' +
    paths[key] +
    '"/></svg>'
  );
}
export function setIcons(parent = document) {
  for (const el of parent.querySelectorAll('[data-icon]'))
    el.innerHTML = icon(el.dataset.icon, el.dataset.size || 18);
}
