import { clamp } from '../sim/controller.js';

export function controls(onShortcut) {
  const pressed = new Set(),
    sticks = { left: [0, 0], right: [0, 0] };
  const keys = [
    'KeyW',
    'KeyS',
    'KeyD',
    'KeyA',
    'KeyQ',
    'KeyE',
    'ArrowUp',
    'ArrowDown',
    'ArrowRight',
    'ArrowLeft',
    'ShiftLeft',
    'ShiftRight',
  ];
  window.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey || document.querySelector('dialog[open]')) return;
    if (event.target.matches?.('input,select')) return;
    if (keys.includes(event.code)) {
      event.preventDefault();
      pressed.add(event.code);
      return;
    }
    if (event.code === 'Space' && event.target.matches?.('button:focus-visible')) return;
    if (!event.repeat && onShortcut(event.code)) event.preventDefault();
  });
  window.addEventListener('keyup', (e) => pressed.delete(e.code));
  for (const el of document.querySelectorAll('[data-stick]')) {
    const name = el.dataset.stick;
    function move(e) {
      const { left, top, width } = el.getBoundingClientRect(),
        r = width / 2;
      const x = (e.clientX - left - r) / r,
        y = (top + r - e.clientY) / r;
      const scale = 1 / Math.max(1, Math.hypot(x, y));
      sticks[name] = [x * scale, y * scale];
      el.firstElementChild.style.transform =
        'translate(' + x * scale * r * 0.64 + 'px,' + -y * scale * r * 0.64 + 'px)';
    }
    el.onpointerdown = (e) => {
      el.setPointerCapture(e.pointerId);
      move(e);
    };
    el.onpointermove = (e) => {
      if (el.hasPointerCapture(e.pointerId)) move(e);
    };
    el.onlostpointercapture = () => {
      sticks[name] = [0, 0];
      el.firstElementChild.style.transform = '';
    };
  }
  const key = (code) => Number(pressed.has(code));
  function axis(value) {
    const magnitude = Math.max(0, (Math.abs(value || 0) - 0.12) / 0.88);
    return Math.sign(value || 0) * magnitude;
  }
  return {
    clear() {
      pressed.clear();
      sticks.left = sticks.right = [0, 0];
      document.querySelectorAll('[data-stick] span').forEach((el) => (el.style.transform = ''));
    },
    command() {
      let game;
      try {
        game = Array.from(navigator.getGamepads?.() || []).find((g) => g?.mapping === 'standard');
      } catch {}
      const axes = game?.axes || [];
      const rate = key('ShiftLeft') || key('ShiftRight') || game?.buttons[5]?.pressed ? 1 : 0.62;
      return {
        pitch: rate * clamp(key('KeyW') - key('KeyS') + sticks.right[1] - axis(axes[3])),
        roll: rate * clamp(key('KeyD') - key('KeyA') + sticks.right[0] + axis(axes[2])),
        climb: rate * clamp(key('ArrowUp') - key('ArrowDown') + sticks.left[1] - axis(axes[1])),
        yaw:
          rate *
          clamp(key('ArrowRight') - key('ArrowLeft') + key('KeyE') - key('KeyQ') + sticks.left[0] + axis(axes[0])),
      };
    },
  };
}

export class Sound {
  enabled = false;
  toggle() {
    if (!this.ctx) {
      const ctx = (this.ctx = new AudioContext());
      this.master = ctx.createGain();
      this.master.gain.value = 0;
      this.master.connect(ctx.destination);
      this.rotors = [1, 1.026, 2.07].map((ratio) => {
        const o = ctx.createOscillator();
        o.type = 'triangle';
        o.connect(this.master);
        o.start();
        return { o, ratio };
      });
    }
    this.ctx.resume().catch(() => {});
    this.enabled = !this.enabled;
    this.cue(690);
    this.update(false, 0);
  }
  update(flying, speed) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.enabled && flying ? 0.021 : 0, t, 0.055);
    for (const { o, ratio } of this.rotors) o.frequency.setTargetAtTime((108 + speed * 6.5) * ratio, t, 0.06);
  }
  cue(hz) {
    if (!this.enabled) return;
    const ctx = this.ctx,
      t = ctx.currentTime,
      tone = ctx.createOscillator(),
      volume = ctx.createGain();
    tone.frequency.value = hz;
    volume.gain.setValueAtTime(0.065, t);
    volume.gain.exponentialRampToValueAtTime(0.0001, t + 0.29);
    tone.connect(volume).connect(ctx.destination);
    tone.start(t);
    tone.stop(t + 0.3);
  }
}
