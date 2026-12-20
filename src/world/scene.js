import * as T from 'three';
import { makeQuad } from './quad.js';
import { addAlpine } from './alpine.js';
import { addCourse } from './course.js';
import { clamp } from '../sim/controller.js';

const rad = Math.PI / 180;
export function makeWorld(canvas, invalidate) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(57, 1, 0.025, 1500);
  addAlpine(scene);
  const quad = makeQuad();
  scene.add(quad.group);
  const shadow = new T.Mesh(
    new T.CircleGeometry(0.22, 24),
    new T.MeshBasicMaterial({
      color: 0x111b29,
      opacity: 0.35,
      transparent: true,
      depthWrite: false,
    }),
  );
  shadow.rotation.x = -Math.PI / 2;
  scene.add(shadow);
  let course,
    track,
    width,
    height,
    drag,
    angle = 0.58,
    elevation = 0.37,
    radius = 1.8;
  const orbit = () => canvas.style.cursor === 'grab' || canvas.style.cursor === 'grabbing';
  canvas.addEventListener('pointerdown', (e) => {
    if (!orbit()) return;
    drag = [e.clientX, e.clientY];
    canvas.setPointerCapture(e.pointerId);
    canvas.style.cursor = 'grabbing';
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag) return;
    angle -= (e.clientX - drag[0]) * 0.008;
    elevation = clamp(elevation + (e.clientY - drag[1]) * 0.008, 0.02, 1.48);
    drag = [e.clientX, e.clientY];
    invalidate();
  });
  canvas.addEventListener('lostpointercapture', () => {
    drag = null;
    if (orbit()) canvas.style.cursor = 'grab';
  });
  canvas.addEventListener(
    'wheel',
    (e) => {
      if (!orbit()) return;
      e.preventDefault();
      radius = clamp(radius * Math.exp(e.deltaY * 0.001), 0.48, 18);
      invalidate();
    },
    { passive: false },
  );
  function draw(frame, mode) {
    if (width !== canvas.clientWidth || height !== canvas.clientHeight) {
      width = Math.max(1, canvas.clientWidth);
      height = Math.max(1, canvas.clientHeight);
      renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.8, Math.sqrt(3800000 / (width * height))));
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
    }
    if (frame.track !== track) {
      course?.dispose();
      track = frame.track;
      course = addCourse(scene, track);
    }
    const { pos, quat, vel, heading, elapsed, passed, speed } = frame;
    const next = passed % track.gates.length;
    course.highlight(passed === track.gates.length * frame.laps ? -1 : next);
    quad.group.position.copy(pos);
    quad.group.quaternion.copy(quat);
    quad.group.visible = mode !== 'FPV';
    quad.update(elapsed, elapsed > 0 ? 0.43 + speed * 0.026 : 0);
    shadow.position.set(pos.x + pos.y * 1.05, 0.032, pos.z - pos.y * 0.54);
    shadow.material.opacity = 0.46 / (1 + pos.y * 0.33);
    canvas.style.cursor = mode === 'Orbit' ? (drag ? 'grabbing' : 'grab') : 'default';
    const s = Math.sin(heading),
      c = Math.cos(heading);
    const zoom = clamp(speed / 10, 0, 1);
    let fov = 57;
    if (mode === 'FPV') {
      fov = 83;
      camera.position.set(0, 0.018, -0.094).applyQuaternion(quat).add(pos);
      camera.quaternion.copy(quat);
      camera.rotateX(10 * rad);
    } else if (mode === 'Orbit') {
      const reach = radius * Math.cos(elevation);
      camera.position.set(reach * Math.sin(angle), radius * Math.sin(elevation), reach * Math.cos(angle)).add(pos);
      camera.lookAt(pos);
      fov = 47;
    } else {
      const tilt = 3.4 * rad - Math.atan2(vel.y, 10) * 0.48;
      const reach = 0.7 + 0.23 * zoom;
      camera.position.set(
        pos.x - s * reach,
        Math.max(0.16, pos.y + reach * Math.tan(0.264 + tilt)),
        pos.z + c * reach,
      );
      camera.rotation.set(-tilt, -heading, 0, 'YXZ');
      fov += zoom * 7;
    }
    camera.fov = Math.max(fov, Math.min(86, (2 * Math.atan(0.355 / camera.aspect)) / rad));
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
    const gate = track.gates[next];
    const top = gate.center.clone();
    top.y += gate.height / 2 + 0.35;
    top.project(camera);
    return {
      x: (width * (1 + top.x)) / 2,
      y: (height * (1 - top.y)) / 2,
      visible: top.z > 0 && top.z < 1 && Math.abs(top.x) < 0.82 && Math.abs(top.y) < 0.8,
    };
  }
  return { draw };
}
