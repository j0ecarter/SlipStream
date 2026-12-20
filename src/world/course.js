import * as T from 'three';
import { raceLine } from '../sim/controller.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const orange = '#ff5019',
  ink = '#202530',
  ivory = '#fffcf3';
const up = new T.Vector3(0, 1, 0);
function art(w, h, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const c = canvas.getContext('2d');
  draw(c, w, h);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  return new T.MeshBasicMaterial({ map, side: T.DoubleSide });
}
function slashes(c, x, y, h, color) {
  c.save();
  c.translate(x, y);
  c.transform(1, 0, -0.45, 1, 0, 0);
  c.fillStyle = color;
  for (let i = 0; i < 3; i++) c.fillRect(i * h * 0.45, 0, h * 0.31, h);
  c.restore();
}
function print(c, text, x, y, size, color, align = 'center') {
  c.font = 'italic 900 ' + size + 'px Arial, sans-serif';
  c.textAlign = align;
  c.textBaseline = 'middle';
  c.fillStyle = color;
  c.fillText(text, x, y);
}
function gateFace(number, active) {
  const color = active ? orange : ink;
  return art(1024, 80, (c, w, h) => {
    c.fillStyle = color;
    c.fillRect(0, 0, w, h);
    for (const side of [-1, 1]) {
      c.save();
      c.translate(w / 2, 0);
      c.scale(side, 1);
      for (const x of [118, 158, 198]) {
        c.fillStyle = ivory;
        c.beginPath();
        c.moveTo(x, h / 2);
        for (const [a, b] of [
          [18, 9],
          [37, 9],
          [19, h / 2],
          [37, h - 9],
          [18, h - 9],
        ])
          c.lineTo(x + a, b);
        c.fill();
      }
      for (let a = 0; a < 7; a++)
        for (let b = 0; b < 4; b++) {
          c.fillStyle = (a + b) % 2 ? ivory : ink;
          c.fillRect(w / 2 - (a + 1) * 20, 20 * b, 20, 20);
        }
      c.restore();
    }
    print(c, String(number).padStart(2, '0'), 512, 44, 76, ivory);
  });
}
function postFace(active) {
  return art(64, 896, (c, w, h) => {
    c.fillStyle = active ? orange : ink;
    c.fillRect(0, 0, w, h);
    for (const y of [52, 96, 140, 710, 754, 798]) {
      c.fillStyle = ivory;
      c.beginPath();
      c.moveTo(0, y);
      c.lineTo(32, y - 19);
      c.lineTo(64, y);
      c.lineTo(64, y + 22);
      c.lineTo(32, y + 3);
      c.lineTo(0, y + 22);
      c.fill();
    }
    c.translate(32, 450);
    c.rotate(-Math.PI / 2);
    print(c, 'SLIPSTREAM', 0, 3, 48, ivory);
  });
}

export function addCourse(scene, track) {
  const root = new T.Group();
  scene.add(root);
  const batched = new Map();
  const gray = new T.MeshLambertMaterial({ color: 0x2b3137 });
  const white = new T.MeshLambertMaterial({ color: 0xf8f6f1 });
  const red = new T.MeshLambertMaterial({ color: 0xff521b });
  const paint = new T.MeshBasicMaterial({
    color: 0xfff9ec,
    transparent: true,
    opacity: 0.86,
    depthWrite: false,
    side: T.DoubleSide,
  });
  const shade = new T.MeshBasicMaterial({
    color: 0x14213b,
    transparent: true,
    opacity: 0.27,
    depthWrite: false,
    side: T.DoubleSide,
  });
  const dark = new T.MeshBasicMaterial({ color: 0x121822 });
  const postMats = [postFace(false), postFace(true)];
  const frames = [];
  function batch(mesh) {
    mesh.updateMatrix();
    const g = mesh.geometry.applyMatrix4(mesh.matrix);
    if (!batched.has(mesh.material)) batched.set(mesh.material, []);
    batched.get(mesh.material).push(g);
  }
  function patch(points, mat) {
    const g = new T.BufferGeometry().setFromPoints(points);
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.computeVertexNormals();
    batch(new T.Mesh(g, mat));
  }
  const ribbon = (a, b, c, d, mat) => patch([a, b, c, d], mat);
  const shift = (p, v, m) => p.clone().addScaledVector(v, m);
  const centers = raceLine(track).map((p) => p.setY(0.025));
  // Guide the first approach down the middle of the launch lane, then
  // smoothly join the flight line on the return to the start.
  for (const p of centers) {
    if (p.z > track.gates[0].center.z && p.x < track.spawn.x + 6) {
      const t = T.MathUtils.smoothstep(p.z, track.spawn.z - 1, track.spawn.z + 6);
      p.x = T.MathUtils.lerp(track.spawn.x, p.x, t);
    }
  }
  const curve = new T.CatmullRomCurve3(centers, true, 'centripetal');
  curve.arcLengthDivisions = centers.length * 2;
  const n = Math.floor(curve.getLength() * 2.5);
  let prior;
  for (let i = 0; i <= n; i++) {
    const u = i / n,
      p = curve.getPointAt(u),
      f = curve.getTangentAt(u);
    const r = f.clone().cross(up);
    const edge = [-2.88, -2.79, 2.79, 2.88].map((x) => shift(p, r, x));
    if (prior) {
      for (const j of [0, 2]) ribbon(prior[j], prior[j + 1], edge[j + 1], edge[j], paint);
    }
    prior = edge;
    if (i % 33 === 13) {
      for (let k = 0; k < 3; k++) {
        const v = shift(p, f, k * 0.63);
        for (const sign of [-1, 1]) {
          const a = shift(shift(v, r, sign * 0.73), f, -0.4);
          ribbon(v, a, shift(a, f, -0.24), shift(v, f, -0.24), paint);
        }
      }
    }
  }
  // The final approach to the start has a painted timing line.
  const start = track.gates[0].center;
  for (let i = 0; i < 22; i++)
    for (let j = 0; j < 2; j++) {
      const x = start.x - 2.75 + i * 0.25,
        z = start.z + 0.56 + j * 0.25;
      patch(
        [
          [x, z],
          [x + 0.25, z],
          [x + 0.25, z + 0.25],
          [x, z + 0.25],
        ].map(([x, z]) => new T.Vector3(x, 0.04, z)),
        (i + j) % 2 ? dark : paint,
      );
    }
  for (const [i, gate] of track.gates.entries()) {
    const { center, normal, width: w, height: h } = gate;
    const angle = Math.atan2(-normal.x, -normal.z);
    const lo = center.y - h / 2,
      hi = center.y + h / 2;
    const basis = new T.Quaternion().setFromAxisAngle(up, angle);
    const point = (x, y, z) => new T.Vector3(x, y - center.y, z).applyQuaternion(basis).add(center);
    const box = (x, y, z, a, b, d, mat) => {
      const mesh = new T.Mesh(new T.BoxGeometry(a, b, d), mat);
      mesh.position.copy(point(x, y, z));
      mesh.quaternion.copy(basis);
      batch(mesh);
    };
    function face(x, y, z, a, b, mat) {
      const m = new T.Mesh(new T.PlaneGeometry(a, b), mat);
      m.position.copy(point(x, y, z));
      m.quaternion.copy(basis);
      root.add(m);
      return m;
    }
    function shadow(x1, y1, x2, y2, d) {
      const project = (x, y, z) => point(x, y, z).add(new T.Vector3(y * 1.05, 0.023 - y, -y * 0.54));
      patch([project(x1, y1, -d), project(x1, y1, d), project(x2, y2, d), project(x2, y2, -d)], shade);
    }
    const frame = { top: [], struts: [], mats: [gateFace(i + 1, false), gateFace(i + 1, true)] };
    for (const s of [-1, 1]) {
      const x = s * (w / 2 + 0.13);
      box(x, lo / 2, 0, 0.16, lo, 0.16, gray);
      box(x, 0.085, 0, 0.46, 0.17, 0.71, gray);
      box(x, 0.185, 0, 0.36, 0.06, 0.57, red);
      box(x, center.y, 0, 0.26, h, 0.26, gray);
      box(x, center.y, 0, 0.266, h * 0.96, 0.17, white);
      for (const side of [-1, 1]) {
        const post = face(x, center.y, 0.132 * side, 0.26, h, postMats[0]);
        if (side < 0) post.rotateY(Math.PI);
        frame.struts.push(post);
      }
      shadow(x, 0, x, hi, 0.19);
      for (let i = 1; i <= 3; i++) box(x + s * 0.17, 0.011, -i * 0.38, 0.2, 0.022, 0.31, white);
    }
    box(0, hi + 0.13, 0, w + 0.52, 0.26, 0.26, gray);
    for (const side of [-1, 1]) {
      const panel = face(0, hi + 0.13, 0.134 * side, w + 0.52, 0.29, frame.mats[0]);
      if (side < 0) panel.rotateY(Math.PI);
      frame.top.push(panel);
    }
    box(0, lo - 0.13, 0, w + 0.52, 0.26, 0.26, gray);
    box(0, lo - 0.057, 0, w, 0.114, 0.267, white);
    box(0, lo - 0.176, 0, w * 0.34, 0.12, 0.268, red);
    shadow(-w / 2, hi, w / 2, hi, 0.15);
    shadow(-w / 2, lo, w / 2, lo, 0.15);
    frames.push(frame);
  }
  const banner = art(160, 720, (c, w, h) => {
    c.fillStyle = ink;
    c.fillRect(0, 0, w, h);
    c.fillStyle = orange;
    c.fillRect(0, 0, w, 148);
    c.fillRect(0, h - 30, w, 30);
    slashes(c, 53, 41, 64, ivory);
    c.translate(80, 414);
    c.rotate(-Math.PI / 2);
    print(c, 'SLIPSTREAM', 0, 6, 65, ivory);
  });
  // Flexible pennants and signage are visual course furniture.
  for (const s of [-1, 1])
    for (const i of [0, 1, 2]) {
      const x = start.x + s * (6.2 + i * 0.46),
        z = start.z + 0.1 - i * 7.6;
      const mesh = new T.Mesh(new T.CylinderGeometry(0.027, 0.036, 4.5, 8), gray);
      mesh.position.set(x, 2.25, z);
      batch(mesh);
      const sheet = new T.Mesh(new T.PlaneGeometry(0.86, 3.88, 5, 10), banner);
      const pos = sheet.geometry.attributes.position;
      for (let k = 0; k < pos.count; k++) {
        const u = pos.getX(k) + 0.43,
          v = pos.getY(k);
        pos.setXYZ(
          k,
          s * (u + 0.1 * Math.max(v - 0.55, 0) ** 2),
          v - 0.08 * u,
          0.18 * Math.sin(5 * u + v * 0.9) * u,
        );
      }
      if (s < 0) {
        const uv = sheet.geometry.attributes.uv;
        for (let k = 0; k < uv.count; k++) uv.setX(k, 1 - uv.getX(k));
      }
      sheet.position.set(x, 2.52, z);
      sheet.rotation.y = -s * 0.22;
      batch(sheet);
      const p = new T.Vector3(x, 0.021, z),
        b = p.clone().add(new T.Vector3(4.7, 0, -2.42));
      patch(
        [p, b, b.clone().add(new T.Vector3(s * 0.8, 0, 0)), p.clone().add(new T.Vector3(s * 0.2, 0, 0))],
        shade,
      );
    }
  for (const [mat, geos] of batched) {
    const parts = geos.map((g) => (g.index ? g.toNonIndexed() : g));
    const combined = mergeGeometries(parts, false);
    root.add(new T.Mesh(combined, mat));
    parts.forEach((g) => g.dispose());
    geos.forEach((g) => g.dispose());
  }
  let active = -1;
  function highlight(index) {
    if (index === active) return;
    active = index;
    frames.forEach((f, i) => {
      const flag = Number(index === i);
      f.top.forEach((m) => (m.material = f.mats[flag]));
      f.struts.forEach((m) => (m.material = postMats[flag]));
    });
  }
  highlight(0);
  return {
    highlight,
    dispose() {
      scene.remove(root);
      const mats = new Set([...postMats, ...frames.flatMap((f) => f.mats)]);
      root.traverse((m) => {
        if (m.isMesh) {
          m.geometry.dispose();
          mats.add(m.material);
        }
      });
      mats.forEach((m) => {
        m.map?.dispose();
        m.dispose();
      });
    },
  };
}
