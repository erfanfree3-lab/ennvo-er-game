// Teclado, ratón, joystick virtual y botones móviles estilo Free Fire.
import { clampFireJoystickOffset } from './aim.js';

const GAME_KEYS = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft', 'KeyT', 'KeyC', 'ControlLeft', 'KeyR', 'KeyE',
  'KeyQ', 'KeyF', 'KeyZ', 'KeyG', 'KeyB', 'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Tab',
]);

export class Input {
  constructor() {
    this.keys = new Set();
    this.pressed = new Set();
    this.mouse = [false, false, false];
    this.mousePressed = [false, false, false];
    this.dx = 0;
    this.dy = 0;
    this.wheel = 0;
    this.dragUpPx = 0;
    this.recentUpFlickPx = 0;

    // Controles táctiles / Free Fire HUD
    this.virtualFire = false;
    this.virtualFirePressed = false;
    this.virtualGlooPressed = false;
    this.virtualJumpPressed = false;
    this.virtualCrouchHeld = false;
    this.virtualCrouchPressed = false;
    this.virtualScopeToggled = false;
    this.virtualSprintToggled = false;
    this.virtualReloadPressed = false;
    this.joyX = 0;
    this.joyY = 0;
    this.joyActive = false;

    this.enabled = false;
    this.hudEditMode = false;
    this.locked = false;
    this.freeLook = false;
    this.scopeActive = false;

    addEventListener('keydown', (e) => {
      if (!this.enabled || this.hudEditMode) return;
      if (GAME_KEYS.has(e.code)) e.preventDefault();
      if (e.repeat) return;
      this.keys.add(e.code);
      this.pressed.add(e.code);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('mousedown', (e) => {
      if (!this.enabled || this.hudEditMode || e.button > 2) return;
      if (e.target && e.target.closest && e.target.closest('.hud-btn, #hud-controls, #weapon-box, #topleft, #cs-shop, #cs-board')) return;
      this.mouse[e.button] = true;
      this.mousePressed[e.button] = true;
    });
    addEventListener('mouseup', (e) => {
      if (e.button <= 2) this.mouse[e.button] = false;
    });
    addEventListener('mousemove', (e) => {
      if (!this.enabled || this.hudEditMode || !(this.locked || this.freeLook || this.mouse[0])) return;
      if (this.virtualFire || this.joyActive) return;
      if (!this.locked && e.target && e.target.closest && e.target.closest('.hud-btn, #hud-controls, #weapon-box, #topleft, #cs-shop, #cs-board')) return;
      const mx = e.movementX || 0;
      const my = e.movementY || 0;
      // Discard Chromium pointer-lock warp glitches and cap per-event jump for silky mouse rotation
      if (Math.abs(mx) > 260 || Math.abs(my) > 260) return;
      const cmx = Math.max(-140, Math.min(140, mx));
      const cmy = Math.max(-140, Math.min(140, my));
      this.dx += cmx;
      this.dy += cmy;
      if (cmy < -1.5) {
        this.recentUpFlickPx = Math.min(120, this.recentUpFlickPx + (-cmy));
      }
      if ((this.mouse[0] || this.scopeActive) && cmy < 0) {
        this.dragUpPx += -cmy;
      }
    });

    // Smooth touch/pen screen swipe camera look on mobile & tablet
    let lookPointerId = null;
    let lookLastX = 0;
    let lookLastY = 0;
    const endLookPointer = (e) => {
      if (lookPointerId !== null && e.pointerId === lookPointerId) lookPointerId = null;
    };
    addEventListener('pointerdown', (e) => {
      if (!this.enabled || this.hudEditMode || e.pointerType === 'mouse' || lookPointerId !== null) return;
      if (e.target && e.target.closest && e.target.closest('.hud-btn, #hud-controls, #weapon-box, #topleft, #joystick, #cs-shop, #cs-board')) return;
      lookPointerId = e.pointerId;
      lookLastX = e.clientX;
      lookLastY = e.clientY;
    });
    addEventListener('pointermove', (e) => {
      if (!this.enabled || this.hudEditMode || e.pointerId !== lookPointerId) return;
      const dx = (e.clientX - lookLastX) * 1.85;
      const dy = (e.clientY - lookLastY) * 1.85;
      lookLastX = e.clientX;
      lookLastY = e.clientY;
      this.dx += dx;
      this.dy += dy;
      if (dy < -1.5) {
        this.recentUpFlickPx = Math.min(120, this.recentUpFlickPx + (-dy));
      }
      if ((this.virtualFire || this.scopeActive) && dy < 0) {
        this.dragUpPx += -dy;
      }
    });
    addEventListener('pointerup', endLookPointer);
    addEventListener('pointercancel', endLookPointer);

    addEventListener('wheel', (e) => {
      if (this.enabled && !this.hudEditMode) this.wheel += Math.sign(e.deltaY);
    }, { passive: true });
    addEventListener('contextmenu', (e) => e.preventDefault());
    addEventListener('blur', () => { lookPointerId = null; this.clear(); });
  }

  bindHudControls(els) {
    const { fireBtn, fireThumbEl, leftFireBtn, glooBtn, jumpBtn, crouchBtn, scopeBtn, runBtn, reloadBtn, joystickEl, joyThumbEl } = els;

    const bindDragFire = (btn, thumbEl = null) => {
      if (!btn) return;
      let activeId = null;
      let startX = 0;
      let startY = 0;
      let lastX = 0;
      let lastY = 0;
      const resetThumb = () => {
        if (thumbEl) thumbEl.style.transform = 'translate3d(0px, 0px, 0)';
      };
      const endFire = (e) => {
        if (activeId !== null && (e.pointerId === undefined || e.pointerId === activeId)) {
          activeId = null;
          this.virtualFire = false;
          btn.classList.remove('active');
          resetThumb();
        }
      };
      btn.addEventListener('pointerdown', (e) => {
        if (!this.enabled || this.hudEditMode) return;
        e.preventDefault();
        e.stopPropagation();
        activeId = e.pointerId;
        startX = e.clientX;
        startY = e.clientY;
        lastX = e.clientX;
        lastY = e.clientY;
        this.virtualFire = true;
        this.virtualFirePressed = true;
        btn.classList.add('active');
        resetThumb();
        try { btn.setPointerCapture(e.pointerId); } catch {}
      });
      btn.addEventListener('pointermove', (e) => {
        if (!this.enabled || this.hudEditMode || activeId !== e.pointerId) return;
        const mx = e.clientX - lastX;
        const my = e.clientY - lastY;
        lastX = e.clientX;
        lastY = e.clientY;
        if (thumbEl) {
          const maxR = Math.max(16, (btn.clientWidth || 84) * 0.28);
          const off = clampFireJoystickOffset(e.clientX - startX, e.clientY - startY, maxR);
          thumbEl.style.transform = `translate3d(${off.x.toFixed(1)}px, ${off.y.toFixed(1)}px, 0)`;
          this.dx += mx * 1.65;
          this.dy += my * 1.65;
        }
        const upDy = -my;
        if (upDy > 0) {
          const up = upDy * 2.4;
          this.dragUpPx += up;
          this.recentUpFlickPx = Math.min(120, this.recentUpFlickPx + up);
        }
      });
      btn.addEventListener('pointerup', endFire);
      btn.addEventListener('pointercancel', endFire);
    };

    bindDragFire(fireBtn, fireThumbEl);
    bindDragFire(leftFireBtn, null);

    if (glooBtn) {
      glooBtn.addEventListener('pointerdown', (e) => {
        if (!this.enabled || this.hudEditMode) return;
        e.preventDefault();
        e.stopPropagation();
        this.virtualGlooPressed = true;
      });
    }

    if (jumpBtn) {
      jumpBtn.addEventListener('pointerdown', (e) => {
        if (!this.enabled || this.hudEditMode) return;
        e.preventDefault();
        e.stopPropagation();
        this.virtualJumpPressed = true;
      });
    }

    if (crouchBtn) {
      let cId = null;
      const endCrouch = (e) => {
        if (cId !== null && (e.pointerId === undefined || e.pointerId === cId)) {
          cId = null;
          this.virtualCrouchHeld = false;
        }
      };
      crouchBtn.addEventListener('pointerdown', (e) => {
        if (!this.enabled || this.hudEditMode) return;
        e.preventDefault();
        e.stopPropagation();
        cId = e.pointerId;
        this.virtualCrouchHeld = true;
        this.virtualCrouchPressed = true;
        try { crouchBtn.setPointerCapture(e.pointerId); } catch {}
      });
      crouchBtn.addEventListener('pointerup', endCrouch);
      crouchBtn.addEventListener('pointercancel', endCrouch);
    }

    if (scopeBtn) {
      scopeBtn.addEventListener('pointerdown', (e) => {
        if (!this.enabled || this.hudEditMode) return;
        e.preventDefault();
        e.stopPropagation();
        this.virtualScopeToggled = true;
      });
    }

    if (runBtn) {
      runBtn.addEventListener('pointerdown', (e) => {
        if (!this.enabled || this.hudEditMode) return;
        e.preventDefault();
        e.stopPropagation();
        this.virtualSprintToggled = true;
      });
    }

    if (reloadBtn) {
      reloadBtn.addEventListener('pointerdown', (e) => {
        if (!this.enabled || this.hudEditMode) return;
        e.preventDefault();
        e.stopPropagation();
        this.virtualReloadPressed = true;
      });
    }

    if (joystickEl && joyThumbEl) {
      let jId = null;
      const updateStick = (e) => {
        const r = joystickEl.getBoundingClientRect();
        const cx = r.left + r.width * 0.5;
        const cy = r.top + r.height * 0.5;
        const maxR = r.width * 0.36;
        let dx = e.clientX - cx;
        let dy = e.clientY - cy;
        const d = Math.hypot(dx, dy);
        if (d > maxR) {
          dx = (dx / d) * maxR;
          dy = (dy / d) * maxR;
        }
        this.joyX = dx / maxR;
        this.joyY = -dy / maxR; // +1 es hacia adelante (arriba)
        joyThumbEl.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;
      };
      const endStick = (e) => {
        if (jId !== null && (e.pointerId === undefined || e.pointerId === jId)) {
          jId = null;
          this.joyActive = false;
          this.joyX = 0;
          this.joyY = 0;
          joyThumbEl.style.transform = 'translate3d(0px, 0px, 0)';
        }
      };
      joystickEl.addEventListener('pointerdown', (e) => {
        if (!this.enabled || this.hudEditMode) return;
        e.preventDefault();
        e.stopPropagation();
        jId = e.pointerId;
        this.joyActive = true;
        updateStick(e);
        try { joystickEl.setPointerCapture(e.pointerId); } catch {}
      });
      joystickEl.addEventListener('pointermove', (e) => {
        if (!this.enabled || this.hudEditMode || jId !== e.pointerId) return;
        updateStick(e);
      });
      joystickEl.addEventListener('pointerup', endStick);
      joystickEl.addEventListener('pointercancel', endStick);
    }
  }

  down(code) { return this.keys.has(code); }
  hit(code) { return this.pressed.has(code); }

  clear() {
    this.keys.clear();
    this.pressed.clear();
    this.mouse.fill(false);
    this.mousePressed.fill(false);
    this.virtualFire = false;
    this.virtualFirePressed = false;
    this.virtualGlooPressed = false;
    this.virtualJumpPressed = false;
    this.virtualCrouchHeld = false;
    this.virtualCrouchPressed = false;
    this.virtualScopeToggled = false;
    this.virtualSprintToggled = false;
    this.virtualReloadPressed = false;
    this.joyActive = false;
    this.joyX = 0;
    this.joyY = 0;
    this.dx = this.dy = this.wheel = this.dragUpPx = this.recentUpFlickPx = 0;
  }

  endFrame() {
    this.pressed.clear();
    this.mousePressed.fill(false);
    this.virtualFirePressed = false;
    this.virtualGlooPressed = false;
    this.virtualJumpPressed = false;
    this.virtualCrouchPressed = false;
    this.virtualScopeToggled = false;
    this.virtualSprintToggled = false;
    this.virtualReloadPressed = false;
    this.recentUpFlickPx = this.recentUpFlickPx > 0.5 ? this.recentUpFlickPx * 0.80 : 0;
    this.dx = this.dy = this.wheel = this.dragUpPx = 0;
  }
}
