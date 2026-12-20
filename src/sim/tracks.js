import { Vector3 } from 'three';

// [east, height, south] in metres from the centre of the field. The normal
// bisects the entry and exit directions. It always points along race travel.
function course(id, name, difficulty, width, height, points) {
  const centres = points.map(p => new Vector3(...p));
  const gates = centres.map((center, i) => {
    const before = centres[(i + points.length - 1) % points.length];
    const after = centres[(i + 1) % points.length];
    const incoming = center.clone().sub(before).setY(0).normalize();
    const outgoing = after.clone().sub(center).setY(0).normalize();
    return {
      center,
      normal: i ? incoming.add(outgoing).normalize() : new Vector3(0, 0, -1),
      width: i ? width : 4.8,
      height: i ? height : 3.8,
    };
  });
  return { id, name, difficulty, spawn: new Vector3(-23, 1.8, 18), gates };
}

export const TRACKS = [
  course('alpine', 'Alpine Circuit', 'Easy', 4.8, 3.8, [
    [-23, 2.3, 9], [-21, 2.35, -14], [-8, 3.2, -29], [12, 3.9, -31],
    [28, 2.5, -14], [25, 2.3, 9], [11, 3.4, 29], [-12, 2.4, 28],
  ]),
  course('switchback', 'Switchback', 'Medium', 4.2, 3.4, [
    [-23, 2.3, 9], [-23, 3.4, -16], [-8, 4.5, -33], [8, 3.8, -19],
    [-1, 2.5, 1], [11, 2.8, 14], [28, 4.7, -4], [42, 3.3, 7],
    [31, 2.4, 27], [10, 4.1, 34], [-14, 2.6, 29],
  ]),
  course('high', 'High Pass', 'Hard', 3.7, 3.1, [
    [-23, 2.3, 9], [-22, 3.3, -12], [-7, 8.5, -32], [14, 11, -29],
    [32, 7, -14], [13, 3.8, -5], [-4, 5, -7], [-8, 10.5, 12],
    [13, 8, 13], [33, 3.7, 20], [14, 2.4, 33], [-13, 4.8, 32],
  ]),
];
