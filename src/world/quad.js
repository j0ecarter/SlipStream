// Slipstream 250. All modelling dimensions below are millimetres, with -Z forward.
// Bake static parts by finish so the hundreds of small fittings cost three draws.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const spin = (x = 0, y = 0, z = 0) =>
  new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z));
const Y = V(0, 1, 0);
const PI = Math.PI;
const TAU = 2 * PI;
const ORANGE = 0xff501a, DARK_ORANGE = 0xc9310b, WHITE = 0xf5f5ed;
const BLACK = 0x10131a, CARBON = 0x252a30, GREY = 0x454b54, SILVER = 0xc9cfd6;

class Parts {
  positions = [];
  normals = [];
  colors = [];
  indices = [];

  add(geometry, tint, at, rotation) {
    const color = new THREE.Color(tint);
    const offset = this.positions.length / 3;
    const {position, normal} = geometry.attributes;
    const v = V(0, 0, 0);
    for (let i = 0; i < position.count; i++) {
      v.fromBufferAttribute(position, i);
      if (rotation) v.applyQuaternion(rotation);
      v.add(at);
      this.positions.push(v.x, v.y, v.z);
      v.fromBufferAttribute(normal, i);
      if (rotation) v.applyQuaternion(rotation);
      this.normals.push(v.x, v.y, v.z);
      this.colors.push(color.r, color.g, color.b);
    }
    if (geometry.index) {
      for (const i of geometry.index.array) this.indices.push(i + offset);
    } else {
      for (let i = 0; i < position.count; i++) this.indices.push(i + offset);
    }
  }

  box(at, dimensions, tint, radius = 0, rotation) {
    this.add(radius ? new RoundedBoxGeometry(...dimensions, 1, radius)
      : new THREE.BoxGeometry(...dimensions), tint, at, rotation);
  }

  cylinder(at, radius, height, tint, sides = 20, rotation, bottomRadius = radius) {
    this.add(new THREE.CylinderGeometry(radius, bottomRadius, height, sides), tint, at, rotation);
  }

  rod(a, b, radius, tint, sides = 10) {
    const delta = b.clone().sub(a);
    const length = delta.length();
    this.cylinder(a.clone().lerp(b, 0.5), radius, length, tint, sides,
      new THREE.Quaternion().setFromUnitVectors(Y, delta.normalize()));
  }

  wire(points, radius, tint) {
    const path = new THREE.CatmullRomCurve3(points);
    this.add(new THREE.TubeGeometry(path, points.length * 3, radius, 6, false),
      tint, V(0, 0, 0));
  }

  mesh(material, name) {
    const geometry = new THREE.BufferGeometry();
    for (const [attribute, data] of [['position', this.positions], ['color', this.colors],
        ['normal', this.normals]]) {
      geometry.setAttribute(attribute, new THREE.Float32BufferAttribute(data, 3));
    }
    geometry.setIndex(this.indices);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    return mesh;
  }
}

function polygon(points) {
  return new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)));
}

function frame(body, alloy, lamps) {
  // Laminated lower decks, flight controller stack, spacers and mounting posts.
  body.box(V(0, -16, 0), [42, 3, 103], CARBON, 1.4);
  body.box(V(0, -12, 0), [38, 5, 95], BLACK, 1.5);
  for (let i = 0; i < 3; i++) {
    body.box(V(0, -8 + i * 5, 0), [34, 1.6, 35], i === 2 ? 0x244841 : CARBON);
    body.box(V(0, -6 + i * 5, 0), [30, 3, 29], BLACK);
  }
  body.box(V(0, 7.5, 0), [40, 3, 105], CARBON, 1.4);
  body.box(V(0, 10.2, -2), [37, 2.5, 98], BLACK);
  for (const z of [-35, 34]) {
    body.box(V(0, -19.5, z), [32, 5, 12], BLACK, 2);
  }
  for (const side of [-1, 1]) {
    for (const z of [-44, -21, 21, 44]) {
      alloy.cylinder(V(17 * side, -1.5, z), 2.3, 15, ORANGE, 8);
      alloy.cylinder(V(17 * side, -18, z), 2.7, 1.3, GREY, 8);
      alloy.cylinder(V(17 * side, 9.4, z), 2.7, 1.2, SILVER, 8);
    }
    // VTX antenna pair, inclined outwards to keep the rear lens clear.
    const base = V(14 * side, 0, 44);
    const tip = V(44 * side, 83, 56);
    const along = (t) => base.clone().lerp(tip, t);
    body.rod(base, along(0.42), 3.3, BLACK);
    body.rod(along(0.31), along(0.92), 1.8, CARBON);
    alloy.rod(along(0.36), along(0.42), 3.4, ORANGE);
    body.rod(along(0.78), along(0.86), 3.2, BLACK);
    body.rod(along(0.85), along(0.98), 6.2, BLACK, 16);
    body.rod(along(0.89), along(0.97), 6.35, ORANGE, 16);
    body.rod(along(0.965), along(0.99), 6, WHITE, 16);
    body.rod(along(0.99), tip, 5.5, BLACK, 16);
  }

  // Rear TPU bumper and recessed position lights.
  body.box(V(0, -3, 48), [44, 22, 13], DARK_ORANGE, 3);
  body.box(V(0, -2, 53), [39, 15, 7], BLACK, 2);
  body.box(V(0, -1, 56.4), [35, 7, 1.5], 0xab0014, 0.7);
  for (let i = -3; i <= 3; i++) {
    lamps.box(V(i * 4.8, -1, 57.3), [4, 5, 1], 0xff101b);
    lamps.box(V(i * 4.8, -1, 57.9), [2.7, 2.5, 0.2], 0xffc09c);
  }
  for (const side of [-1, 1]) {
    alloy.cylinder(V(side * 15, -12, 54.5), 1.6, 1.5, SILVER, 6, spin(PI / 2));
  }
}

function battery(body, alloy) {
  // Rounded shrink-wrapped 6S pack, rubber end guards and twin cinch straps.
  body.box(V(0, 29, 5), [37, 35, 79], WHITE, 4);
  body.box(V(0, 29, -32), [38, 36, 9], BLACK, 3.5);
  body.box(V(0, 29, 41), [38.5, 36, 12], ORANGE, 4);
  body.box(V(0, 28, 46.6), [32, 25, 1.6], BLACK, 0.8);
  body.box(V(0, 28, 47.3), [29, 22, 0.9], CARBON, 0.45);
  for (const x of [-7.3, 0, 7.3]) {
    body.box(V(x, 28, 47.9), [4.5, 13.5, 0.3], x === -7.3 ? ORANGE : WHITE,
      0, spin(0, 0, -0.39));
  }
  for (const side of [-1, 1]) {
    body.box(V(side * 18.52, 27, 4), [0.4, 13, 61], CARBON);
    body.box(V(side * 18.57, 36, 4), [0.4, 3, 61], ORANGE);
  }
  body.box(V(0, 46.4, 1), [22, 0.65, 65], ORANGE);
  for (const z of [-18, 24]) {
    body.box(V(0, 28, z), [41, 42, 11], BLACK, 4.7);
    for (const dz of [-4, 4]) {
      body.box(V(0, 49.1, z + dz), [31, 0.4, 0.8], GREY);
    }
    alloy.box(V(20.5, 32, z), [3, 9, 14], GREY, 1);
    body.box(V(22, 32, z), [1, 4, 9], BLACK);
  }

  // Split power leads and yellow connector on the right of the pack.
  for (const [offset, color] of [[0, 0xcb2619], [4, BLACK]]) {
    body.wire([V(12, 25 + offset, 38), V(25, 23 + offset, 42), V(30, 25 + offset, 23),
      V(29, 27 + offset, 15)], 2, color);
    body.wire([V(27, 24 + offset, -3), V(25, 4 + offset, -15), V(14, 0, -8)],
      1.8, color);
  }
  body.box(V(28, 28, 6), [9, 13, 19], 0xffae15, 2, spin(-0.1));
  body.box(V(28, 28, 6), [9.6, 13.3, 2.5], BLACK, 0.8);
}

function camera(body, alloy) {
  // Front crash cage and a tilted action camera with a multi-ring glass lens.
  body.box(V(0, 12, -50), [37, 12, 23], ORANGE, 3.5);
  const tilt = spin(0.28);
  const at = (x, y, z) => V(x, y, z).applyQuaternion(tilt).add(V(0, 32, -53));
  body.box(at(0, 0, 0), [42, 40, 29], BLACK, 4, tilt);
  body.box(at(0, 0, -1), [43, 41, 12], ORANGE, 4, tilt);
  body.box(at(0, 0, 14.4), [35, 33, 1], GREY, 0.5, tilt);
  body.box(at(0, 0, 15), [32, 30, 1], CARBON, 0.5, tilt);
  const axis = spin(PI / 2 + 0.28);
  for (const [z, r, color] of [[-16, 15, CARBON], [-20, 14, BLACK], [-22, 12, GREY],
      [-23, 10, 0x0d1926], [-24, 6, 0x23394f]]) {
    alloy.cylinder(at(0, 1, z), r, z > -21 ? 5 : 1.5, color, 24, axis);
  }
  alloy.cylinder(at(-3, 4, -25), 1.7, 1, 0xaacaff, 10, axis);
  body.box(V(0, -2, -48), [26, 20, 19], BLACK, 3);
  alloy.cylinder(V(0, -2, -59), 9, 8, GREY, 20, spin(PI / 2));
  alloy.cylinder(V(0, -2, -63), 7, 2, 0x132438, 20, spin(PI / 2));
}

function arm(body, alloy, lamps, x, z) {
  const a = Math.atan2(x, z);
  const along = spin(0, a);
  const at = (side, y, distance) => V(side, y, distance).applyQuaternion(along);
  const outline = polygon([[-11, -8], [11, -8], [10, -31], [6, -103], [11, -117],
    [9, -130], [0, -134], [-9, -130], [-11, -117], [-6, -103], [-10, -31]]);
  const plate = new THREE.ExtrudeGeometry(outline, {depth: 5, bevelThickness: 0.6,
    bevelSize: 0.6, bevelSegments: 1});
  body.add(plate, CARBON, V(0, -14, 0), spin(0, a).multiply(spin(-PI / 2)));
  body.box(at(0, -14.6, 75), [10, 1.8, 76], BLACK, 0, along);
  for (const side of [-1, 1]) {
    body.rod(at(side * 9.2, -11, 40), at(side * 6.6, -11, 103), 0.8, GREY, 6);
  }

  // Three-phase motor harness with tight retaining bands.
  for (const side of [-1, 0, 1]) {
    body.wire([at(side * 3.5, 0.5, 17), at(side * 3.5, -4, 37), at(side * 3, -7, 63),
      at(side * 2.8, -7, 95), at(side * 2.7, -5, 114)], 1.4,
      [0x18191a, 0x6e7071, 0xe73514][side + 1]);
  }
  for (const [d, w, color] of [[48, 9, BLACK], [77, 14, ORANGE], [88, 4, WHITE],
      [100, 6, BLACK]]) {
    body.box(at(0, -10, d), [22 - 0.065 * d, 12, w], color, 1.6, along);
  }

  const hub = (height) => V(x, height, z);
  body.cylinder(hub(-14), 15, 7.2, ORANGE);
  body.cylinder(hub(-18), 12.5, 3.3, DARK_ORANGE);
  body.cylinder(hub(-21), 9, 4, BLACK);
  alloy.cylinder(hub(-8), 14, 5, GREY);
  alloy.cylinder(hub(-4), 12.5, 4, 0xb45f33);
  alloy.cylinder(hub(2.5), 14.5, 9, BLACK, 24);
  alloy.cylinder(hub(0), 14.65, 1.7, ORANGE, 24);
  alloy.cylinder(hub(6.6), 14.55, 1.6, SILVER, 24);
  alloy.cylinder(hub(8.7), 8, 3.2, CARBON, 24, undefined, 14.3);
  for (let i = 0; i < 10; i++) {
    const angle = i * TAU / 10;
    const offset = (r, y) => V(x + Math.sin(angle) * r, y, z + Math.cos(angle) * r);
    alloy.box(offset(13.35, -4), [2.7, 5, 1.6], BLACK, 0, spin(0, angle));
    alloy.box(offset(11, 9), [3.3, 1.2, 5], BLACK, 0, spin(0, angle));
  }
  alloy.cylinder(hub(12), 5.5, 5, SILVER, 14);
  alloy.cylinder(hub(15), 5, 4, BLACK, 10);
  alloy.cylinder(hub(18), 4.4, 4.2, SILVER, 6);
  alloy.cylinder(hub(20), 2.5, 1.7, CARBON, 10);
  if (z > 0) {
    const axis = spin(PI / 2);
    body.cylinder(V(x, -14, z + 14.3), 4.2, 1.8, BLACK, 12, axis);
    lamps.cylinder(V(x, -14, z + 15.4), 2.5, 1.2, 0xff2b15, 12, axis);
  }
}

function propeller() {
  const rotor = new Parts();
  rotor.cylinder(V(0, 0, 0), 7, 4.3, DARK_ORANGE);
  // Sweep, chord taper and progressive twist, with white safety bands at the tips.
  const sections = [
    // radius, centre, width, pitch
    [3, 0, 7, 0.08], [10, 0.5, 8, 0.35], [22, 1.2, 11, 0.35],
    [38, 0.7, 13, 0.23], [51, -1.4, 12.2, 0.17], [55, -2.6, 11.5, 0.15],
    [59, -4, 10.5, 0.12], [62, -5.6, 8, 0.09], [63.5, -6.6, 5.4, 0.06]
  ];
  const ring = ([r, c, w, pitch]) => [-1, 1].map(s => V(r, -s * pitch * w / 2.6, c + s * w / 2));
  for (let i = 0; i < 3; i++) {
    const rotation = spin(0, i * TAU / 3);
    for (let j = 1; j < sections.length; j++) {
      const [a, b] = ring(sections[j - 1]), [c, d] = ring(sections[j]);
      const blade = new THREE.BufferGeometry().setFromPoints([a, b, c, c, b, d]);
      blade.computeVertexNormals();
      rotor.add(blade, j === 6 ? WHITE : ORANGE, V(0, 0, 0), rotation);
    }
  }
  return rotor.mesh(new THREE.MeshPhongMaterial({vertexColors: true,
    specular: 0x333333, shininess: 24, side: THREE.DoubleSide,
    transparent: true, depthWrite: false, forceSinglePass: true}), 'Tri-blade prop');
}

// Radial textures are generated in memory, including in headless model tests.
function radialMap(sample, size = 128) {
  const rgba = new Uint8Array(4 * size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) * 2 / size - 1, v = (y + 0.5) * 2 / size - 1;
      const a = sample(Math.hypot(u, v), Math.atan2(v, u));
      rgba.set([255, 255, 255, Math.round(255 * THREE.MathUtils.clamp(a, 0, 1))],
        4 * (x + y * size));
    }
  }
  const texture = new THREE.DataTexture(rgba, size, size);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

export function makeQuad() {
  const group = new THREE.Group();
  group.name = 'Slipstream 250';
  group.scale.setScalar(0.001);
  group.userData.dimensions = {width: 0.318, height: 0.108, depth: 0.29};
  const body = new Parts(), alloy = new Parts(), lamps = new Parts();
  frame(body, alloy, lamps);
  battery(body, alloy);
  camera(body, alloy);

  const blades = propeller();
  const disc = new THREE.Mesh(new THREE.PlaneGeometry(128, 128).rotateX(-PI / 2),
    new THREE.MeshBasicMaterial({color: ORANGE, transparent: true, depthWrite: false,
      side: THREE.DoubleSide, forceSinglePass: true, map: radialMap((r, a) => {
        if (r <= 0.08 || r > 1) return 0;
        const sweep = (1 + Math.cos(3 * a + 0.6 * r)) / 2;
        return (0.16 + 0.41 * sweep ** 3 + (r > 0.955 ? 0.2 : 0)) * (1.1 - 0.4 * r);
      })}));
  disc.name = 'Prop motion blur';
  const rotors = [];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const x = 95 * sx, z = 81 * sz;
      arm(body, alloy, lamps, x, z);
      const rotor = new THREE.Group();
      rotor.position.set(x, 13.6, z);
      rotor.add(blades.clone(), disc.clone());
      const direction = sx * sz;
      rotor.scale.z = direction;
      // Mirror the parked blades across the centreline.
      const phase = (sx === -1 ? PI : 0) + sx * (sz > 0 ? -0.35 : 0.94);
      rotors.push({rotor, direction, phase});
      group.add(rotor);
    }
  }

  group.add(body.mesh(new THREE.MeshPhongMaterial({vertexColors: true,
    specular: 0x1a1a1a, shininess: 27}), 'Airframe and electronics'));
  group.add(alloy.mesh(new THREE.MeshPhongMaterial({vertexColors: true,
    specular: 0x808080, shininess: 38}), 'Anodised hardware'));
  group.add(lamps.mesh(new THREE.MeshBasicMaterial({vertexColors: true}), 'Tail LEDs'));
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(76, 31),
    new THREE.MeshBasicMaterial({color: 0xff160a, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, map: radialMap(r => Math.max(1 - r, 0) ** 2, 64)}));
  glow.name = 'Rear light falloff';
  glow.position.set(0, -1, 59);
  group.add(glow);

  let previous = 0, angle = 0;
  function update(seconds, power) {
    const dt = Math.max(0, Math.min(0.1, seconds - previous));
    previous = seconds;
    const load = THREE.MathUtils.clamp(power, 0, 1);
    const blur = THREE.MathUtils.smoothstep(load, 0.02, 0.4);
    // Stylised shutter sampling avoids the backwards spin of real-time rotor RPM.
    angle = load ? (angle + dt * (7 + 17 * load)) % TAU : 0;
    blades.material.opacity = 1 - 0.76 * blur;
    disc.material.opacity = blur;
    glow.material.opacity = 0.76 + 0.22 * load;
    for (const {rotor, phase, direction} of rotors) {
      rotor.rotation.y = phase + direction * angle;
      rotor.children[1].visible = blur > 0;
    }
  }
  update(0, 0);
  return {group, update};
}
