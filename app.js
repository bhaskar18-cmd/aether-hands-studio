/**
 * app.js
 * Coordinates the privacy-safe hand calibration gate, Three.js scene engine,
 * MediaPipe hand gesture controls, optional voice commands, mouse fallback,
 * and subtle Web Audio feedback.
 */

import { SceneEngine } from './scene-engine.js';
import { HandTracker } from './hand-tracker.js';
import { VoiceController } from './voice-commands.js';

const RING_CIRCUMFERENCE = 326.72;

// Subtle sci-fi chime using Web Audio API (no external sound files)
function playUnlockChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const ctx = new AudioCtx();
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, ctx.currentTime + i * 0.08);
      gain.gain.exponentialRampToValueAtTime(0.08, ctx.currentTime + i * 0.08 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + i * 0.08 + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + i * 0.08);
      osc.stop(ctx.currentTime + i * 0.08 + 0.4);
    });
  } catch (_) {
    // ignore if browser blocks autoplay audio
  }
}

// DOM References
const sceneCanvas = document.getElementById('scene-canvas');
const webcamVideo = document.getElementById('webcam-video');
const scanCanvas = document.getElementById('scan-canvas');
const pipCanvas = document.getElementById('pip-canvas');
const cameraPip = document.getElementById('camera-pip');
const pipToggleBtn = document.getElementById('pip-toggle-btn');

const scanGate = document.getElementById('scan-gate');
const scanLine = document.getElementById('scan-line');
const scanPlaceholder = document.getElementById('scan-placeholder');
const scanProgressRing = document.getElementById('scan-progress-ring');
const scanPercent = document.getElementById('scan-percent');
const scanStatusLabel = document.getElementById('scan-status-label');
const scanError = document.getElementById('scan-error');
const teleTracking = document.getElementById('tele-tracking');
const teleSpan = document.getElementById('tele-span');
const startScanBtn = document.getElementById('start-scan-btn');
const skipScanBtn = document.getElementById('skip-scan-btn');

const studioHud = document.getElementById('studio-hud');
const trackingPillText = document.getElementById('tracking-pill-text');
const gesturePillText = document.getElementById('gesture-pill-text');
const objectCount = document.getElementById('object-count');

const toastContainer = document.getElementById('toast-container');

function showToast(msg, variant = 'normal') {
  const el = document.createElement('div');
  el.className = `toast ${variant}`;
  el.textContent = msg;
  toastContainer.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.25s ease';
    setTimeout(() => el.remove(), 260);
  }, 2400);
}

// Initialize 3D Scene Engine
const engine = new SceneEngine(sceneCanvas, (count) => {
  objectCount.textContent = count;
});

// Load a subtle starter build immediately so the background behind the scan gate looks alive
engine.loadStarterBuild();

// State flags
let controlsUnlocked = false;
let handModeActive = false;
let wasPinching = false;
let prevPalmPos = null;
let prevTwoHandDist = null;

// ---- HAND TRACKER ----
const tracker = new HandTracker({
  video: webcamVideo,
  scanCanvas,
  pipCanvas,
  onCalibrationProgress: (progress, palmSpan, statusText) => {
    const pct = Math.round(progress * 100);
    scanProgressRing.style.strokeDashoffset = String(RING_CIRCUMFERENCE * (1 - progress));
    scanPercent.textContent = `${pct}%`;
    scanStatusLabel.textContent = statusText;
    teleTracking.textContent = palmSpan ? 'LOCKED ON' : 'SEARCHING';
    if (palmSpan) {
      teleSpan.textContent = `${(palmSpan * 100).toFixed(1)} u`;
      scanPlaceholder.classList.add('hidden');
    }
  },
  onCalibrated: ({ palmSpan }) => {
    scanProgressRing.classList.add('complete');
    scanPercent.textContent = '100%';
    scanPercent.style.color = '#00e599';
    scanStatusLabel.textContent = 'Controls Unlocked!';
    teleTracking.textContent = 'CALIBRATED';
    teleSpan.textContent = `${(palmSpan * 100).toFixed(1)} u`;
    scanLine.classList.remove('active');

    playUnlockChime();
    handModeActive = true;

    setTimeout(() => {
      unlockStudio(true);
      showToast('Hand joint calibration complete — 0 fingerprints stored', 'safe');
    }, 650);
  },
  onHandsFrame: (hands) => {
    if (!controlsUnlocked || !handModeActive) return;
    handleHandsInput(hands);
  }
});

function unlockStudio(withCamera) {
  controlsUnlocked = true;
  scanGate.classList.add('hidden');
  studioHud.classList.remove('hidden');

  if (withCamera) {
    cameraPip.classList.remove('hidden');
    trackingPillText.textContent = 'HANDS CALIBRATED';
  } else {
    cameraPip.classList.add('hidden');
    trackingPillText.textContent = 'MOUSE / DEMO MODE';
  }

  // Configure left-drag for creating directly, right-drag for orbiting
  engine.controls.mouseButtons = {
    LEFT: null,
    MIDDLE: 1, // DOLLY
    RIGHT: 0   // ROTATE
  };
  engine.updateGhostGeometry();
}

function handleHandsInput(hands) {
  if (hands.length === 0) {
    engine.hideAllCursors();
    gesturePillText.textContent = 'GESTURE: NO HAND';
    if (wasPinching) {
      engine.endStroke();
      engine.resetPlaceDebounce();
      wasPinching = false;
    }
    prevPalmPos = null;
    prevTwoHandDist = null;
    return;
  }

  const h0 = hands[0];
  const worldPos0 = engine.mapHandToWorld(h0.position);
  engine.setCursor(0, worldPos0, h0.gesture);
  engine.showGhost(worldPos0);

  if (hands.length >= 2) {
    const h1 = hands[1];
    const worldPos1 = engine.mapHandToWorld(h1.position);
    engine.setCursor(1, worldPos1, h1.gesture);

    // Two-hand pinch -> dynamic zoom / spread
    if (h0.gesture === 'PINCH' && h1.gesture === 'PINCH') {
      const dist = Math.hypot(h0.position.x - h1.position.x, h0.position.y - h1.position.y);
      if (prevTwoHandDist !== null && Math.abs(dist - prevTwoHandDist) > 0.005) {
        const factor = prevTwoHandDist / Math.max(0.05, dist);
        engine.zoomByFactor(factor);
      }
      prevTwoHandDist = dist;
      gesturePillText.textContent = 'GESTURE: TWO-HAND ZOOM';
      if (wasPinching) {
        engine.endStroke();
        wasPinching = false;
      }
      return;
    }
  } else {
    engine.setCursor(1, null);
  }
  prevTwoHandDist = null;

  // Single-hand gestures
  if (h0.gesture === 'PINCH') {
    prevPalmPos = null;
    if (engine.mode === 'draw') {
      if (!wasPinching) engine.startStroke();
      engine.addStrokePoint(worldPos0);
      gesturePillText.textContent = 'GESTURE: PINCH (DRAW)';
    } else if (engine.mode === 'blocks') {
      engine.placeBlockOrShape(worldPos0, true);
      gesturePillText.textContent = 'GESTURE: PINCH (BLOCK)';
    } else if (engine.mode === 'shapes') {
      engine.placeBlockOrShape(worldPos0, false);
      gesturePillText.textContent = 'GESTURE: PINCH (SHAPE)';
    } else if (engine.mode === 'erase') {
      engine.eraseNear(worldPos0, 1.2 * engine.size);
      gesturePillText.textContent = 'GESTURE: PINCH (ERASE)';
    }
    wasPinching = true;
  } else if (h0.gesture === 'FIST') {
    if (wasPinching) {
      engine.endStroke();
      engine.resetPlaceDebounce();
      wasPinching = false;
    }
    prevPalmPos = null;
    const removed = engine.eraseNear(worldPos0, 1.25 * engine.size);
    gesturePillText.textContent = removed ? 'GESTURE: FIST (ERASED!)' : 'GESTURE: FIST (ERASE)';
  } else if (h0.gesture === 'OPEN_PALM') {
    if (wasPinching) {
      engine.endStroke();
      engine.resetPlaceDebounce();
      wasPinching = false;
    }
    if (prevPalmPos) {
      const dx = h0.position.x - prevPalmPos.x;
      const dy = h0.position.y - prevPalmPos.y;
      if (Math.hypot(dx, dy) > 0.002) {
        engine.orbitByDelta(dx, dy);
      }
    }
    prevPalmPos = { ...h0.position };
    gesturePillText.textContent = 'GESTURE: PALM (ORBIT)';
  } else {
    if (wasPinching) {
      engine.endStroke();
      engine.resetPlaceDebounce();
      wasPinching = false;
    }
    prevPalmPos = null;
    gesturePillText.textContent = `GESTURE: ${h0.gesture}`;
  }
}

// ---- SCAN GATE BUTTONS ----
startScanBtn.addEventListener('click', async () => {
  scanError.classList.add('hidden');
  startScanBtn.disabled = true;
  startScanBtn.textContent = 'Starting Camera...';
  scanLine.classList.add('active');
  scanProgressRing.classList.remove('complete');
  scanPercent.style.color = '#00f0ff';

  try {
    await tracker.start();
    startScanBtn.textContent = 'Scanning Joints...';
  } catch (err) {
    scanLine.classList.remove('active');
    startScanBtn.disabled = false;
    startScanBtn.textContent = 'Start Safe Hand Scan';
    scanError.textContent = err.message || 'Camera access denied. You can continue with Mouse / Demo Mode below.';
    scanError.classList.remove('hidden');
  }
});

skipScanBtn.addEventListener('click', () => {
  handModeActive = false;
  unlockStudio(false);
  showToast('Mouse / Demo Mode active — left-drag to create, right-drag to orbit');
});

pipToggleBtn.addEventListener('click', () => {
  const show = tracker.togglePipVideo();
  showToast(show ? 'PiP camera preview visible' : 'PiP set to pure skeleton wireframe');
});

// ---- UI STATE HELPERS ----
function setMode(mode) {
  engine.mode = mode;
  document.querySelectorAll('.mode-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.mode === mode);
  });
  engine.updateGhostGeometry();
}

function setShape(shape) {
  engine.shape = shape;
  setMode('shapes');
  document.querySelectorAll('.shape-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.shape === shape);
  });
  engine.updateGhostGeometry();
}

function setMaterial(mat) {
  engine.materialType = mat;
  document.querySelectorAll('.mat-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.material === mat);
  });
}

function setColor(hex) {
  engine.color = hex;
  document.getElementById('custom-color').value = hex;
  document.querySelectorAll('.swatch').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.color.toLowerCase() === hex.toLowerCase());
  });
  engine.updateGhostGeometry();
}

// Mode buttons
document.querySelectorAll('.mode-btn').forEach((btn) => {
  btn.addEventListener('click', () => setMode(btn.dataset.mode));
});

// Shape buttons
document.querySelectorAll('.shape-btn').forEach((btn) => {
  btn.addEventListener('click', () => setShape(btn.dataset.shape));
});

// Material buttons
document.querySelectorAll('.mat-btn').forEach((btn) => {
  btn.addEventListener('click', () => setMaterial(btn.dataset.material));
});

// Color swatches & picker
document.querySelectorAll('.swatch').forEach((btn) => {
  btn.addEventListener('click', () => setColor(btn.dataset.color));
});
document.getElementById('custom-color').addEventListener('input', (e) => {
  setColor(e.target.value);
});

// Sliders & grid snap
const sizeSlider = document.getElementById('size-slider');
const sizeValue = document.getElementById('size-value');
sizeSlider.addEventListener('input', () => {
  engine.size = parseFloat(sizeSlider.value);
  sizeValue.textContent = `${engine.size.toFixed(1)}x`;
  engine.updateGhostGeometry();
});

const depthSlider = document.getElementById('depth-slider');
const depthValue = document.getElementById('depth-value');
depthSlider.addEventListener('input', () => {
  engine.depthZ = parseFloat(depthSlider.value);
  depthValue.textContent = engine.depthZ.toFixed(1);
});

document.getElementById('snap-toggle').addEventListener('change', (e) => {
  engine.snapToGrid = e.target.checked;
  showToast(engine.snapToGrid ? 'Grid snap enabled' : 'Free air placement enabled');
});

// Action buttons
document.getElementById('undo-btn').addEventListener('click', () => {
  if (!engine.undo()) showToast('Nothing to undo');
});
document.getElementById('redo-btn').addEventListener('click', () => {
  if (!engine.redo()) showToast('Nothing to redo');
});
document.getElementById('demo-btn').addEventListener('click', () => {
  engine.loadStarterBuild();
  showToast('Holographic citadel starter build loaded');
});
document.getElementById('reset-cam-btn').addEventListener('click', () => {
  engine.resetCamera();
  showToast('Camera reset');
});
document.getElementById('clear-btn').addEventListener('click', () => {
  engine.clearScene();
  showToast('Scene cleared');
});

document.getElementById('save-btn').addEventListener('click', () => {
  const n = engine.saveLocal();
  showToast(`Saved ${n} items to browser storage`, 'safe');
});
document.getElementById('load-btn').addEventListener('click', () => {
  const n = engine.loadLocal();
  showToast(n > 0 ? `Loaded ${n} items from storage` : 'No saved creation found');
});

// Re-scan button
document.getElementById('rescan-btn').addEventListener('click', () => {
  studioHud.classList.add('hidden');
  cameraPip.classList.add('hidden');
  scanGate.classList.remove('hidden');
  scanProgressRing.classList.remove('complete');
  scanProgressRing.style.strokeDashoffset = String(RING_CIRCUMFERENCE);
  scanPercent.textContent = '0%';
  scanPercent.style.color = '#00f0ff';
  scanLine.classList.add('active');
  scanError.classList.add('hidden');
  startScanBtn.disabled = false;
  startScanBtn.textContent = 'Start Safe Hand Scan';
  if (tracker.running) {
    tracker.beginCalibration();
  }
});

// Export dropdown
const exportBtn = document.getElementById('export-btn');
const exportMenu = document.getElementById('export-menu');
exportBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  exportMenu.classList.toggle('hidden');
});
document.addEventListener('click', () => exportMenu.classList.add('hidden'));

exportMenu.querySelectorAll('button').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const fmt = btn.dataset.export;
    if (fmt === 'glb') {
      showToast('Generating .GLB 3D model...');
      try {
        await engine.exportGLB();
        showToast('.GLB model downloaded!', 'safe');
      } catch (err) {
        showToast('Export failed: ' + err.message);
      }
    } else if (fmt === 'obj') {
      engine.exportOBJ();
      showToast('.OBJ model downloaded!', 'safe');
    }
  });
});

// Help modal
const helpModal = document.getElementById('help-modal');
document.getElementById('help-btn').addEventListener('click', () => helpModal.classList.remove('hidden'));
document.getElementById('close-help-btn').addEventListener('click', () => helpModal.classList.add('hidden'));
helpModal.addEventListener('click', (e) => {
  if (e.target === helpModal) helpModal.classList.add('hidden');
});

// ---- VOICE COMMANDS ----
const voiceBtn = document.getElementById('voice-btn');
const voice = new VoiceController(
  (cmd) => {
    showToast(`Voice: ${cmd.label}`, 'safe');
    if (cmd.type === 'mode') setMode(cmd.value);
    else if (cmd.type === 'shape') setShape(cmd.value);
    else if (cmd.type === 'material') setMaterial(cmd.value);
    else if (cmd.type === 'color') setColor(cmd.value);
    else if (cmd.type === 'action') {
      if (cmd.value === 'undo') engine.undo();
      else if (cmd.value === 'redo') engine.redo();
      else if (cmd.value === 'clear') engine.clearScene();
      else if (cmd.value === 'save') engine.saveLocal();
      else if (cmd.value === 'load') engine.loadLocal();
      else if (cmd.value === 'export-glb') engine.exportGLB();
      else if (cmd.value === 'reset-cam') engine.resetCamera();
      else if (cmd.value === 'demo') engine.loadStarterBuild();
    }
  },
  (active, message) => {
    voiceBtn.classList.toggle('active', active);
    showToast(message, active ? 'safe' : 'normal');
  }
);
voiceBtn.addEventListener('click', () => voice.toggle());

// ---- MOUSE FALLBACK CREATION CONTROLS ----
let mouseCreating = false;

sceneCanvas.addEventListener('pointerdown', (e) => {
  if (!controlsUnlocked || e.button !== 0) return;
  mouseCreating = true;
  const worldPos = engine.getPointerWorldPos(e.clientX, e.clientY);
  if (engine.mode === 'draw') {
    engine.startStroke();
    engine.addStrokePoint(worldPos);
  } else if (engine.mode === 'blocks') {
    engine.placeBlockOrShape(worldPos, true);
  } else if (engine.mode === 'shapes') {
    engine.placeBlockOrShape(worldPos, false);
  } else if (engine.mode === 'erase') {
    engine.eraseNear(worldPos, 1.3 * engine.size);
  }
});

sceneCanvas.addEventListener('pointermove', (e) => {
  if (!controlsUnlocked) return;
  const worldPos = engine.getPointerWorldPos(e.clientX, e.clientY);
  if (!handModeActive) {
    engine.showGhost(worldPos);
  }
  if (!mouseCreating) return;
  if (engine.mode === 'draw') {
    engine.addStrokePoint(worldPos);
  } else if (engine.mode === 'blocks') {
    engine.placeBlockOrShape(worldPos, true);
  } else if (engine.mode === 'erase') {
    engine.eraseNear(worldPos, 1.3 * engine.size);
  }
});

window.addEventListener('pointerup', () => {
  if (!mouseCreating) return;
  mouseCreating = false;
  engine.endStroke();
  engine.resetPlaceDebounce();
});

sceneCanvas.addEventListener('contextmenu', (e) => e.preventDefault());

// Keyboard shortcuts
window.addEventListener('keydown', (e) => {
  if (!controlsUnlocked) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    engine.undo();
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
    e.preventDefault();
    engine.redo();
  } else if (e.key === '1') setMode('draw');
  else if (e.key === '2') setMode('blocks');
  else if (e.key === '3') setMode('shapes');
  else if (e.key === '4') setMode('erase');
});
