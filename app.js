/**
 * app.js (v2 — Fullscreen AR Camera, Reliable Hand Gestures, Symmetry, Move Mode, Templates)
 */

import { SceneEngine } from './scene-engine.js';
import { HandTracker } from './hand-tracker.js';
import { VoiceController } from './voice-commands.js';

const RING_CIRCUMFERENCE = 326.72;

function playUnlockChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const ctx = new AudioCtx();
    [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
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
  } catch (_) {}
}

// DOM
const sceneCanvas = document.getElementById('scene-canvas');
const webcamVideo = document.getElementById('webcam-video');
const scanCanvas = document.getElementById('scan-canvas');
const pipCanvas = document.getElementById('pip-canvas');
const arBgCanvas = document.getElementById('ar-bg-canvas');
const cameraPip = document.getElementById('camera-pip');
const pipToggleBtn = document.getElementById('pip-toggle-btn');
const pipExpandBtn = document.getElementById('pip-expand-btn');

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
const trackingPill = document.getElementById('tracking-pill');
const trackingPillText = document.getElementById('tracking-pill-text');
const gesturePillText = document.getElementById('gesture-pill-text');
const objectCount = document.getElementById('object-count');

const arModeBtn = document.getElementById('ar-mode-btn');
const camViewBtn = document.getElementById('cam-view-btn');
const pauseHandsBtn = document.getElementById('pause-hands-btn');
const fullscreenBtn = document.getElementById('fullscreen-btn');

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

// Initialize 3D Engine
const engine = new SceneEngine(sceneCanvas, (count) => {
  objectCount.textContent = count;
});
engine.loadTemplate('citadel');

// State
let controlsUnlocked = false;
let handModeActive = false;
let handsPaused = false;
let wasPinching = false;
let prevPalmPos = null;
let prevTwoHandDist = null;
let lastPeaceUndo = 0;

// Camera view: 'pip' | 'ar' | 'hidden'
let cameraView = 'pip';

const tracker = new HandTracker({
  video: webcamVideo,
  scanCanvas,
  pipCanvas,
  arCanvas: arBgCanvas,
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
      showToast('Joint calibration complete — 0 fingerprints stored', 'safe');
    }, 550);
  },
  onHandsFrame: (hands, meta = {}) => {
    if (!controlsUnlocked || !handModeActive) return;
    if (meta.paused) {
      engine.hideAllCursors();
      gesturePillText.textContent = 'PAUSED';
      return;
    }
    handleHandsInput(hands);
  }
});

function applyCameraView(nextView) {
  cameraView = nextView;
  tracker.setCameraView(nextView);

  if (nextView === 'ar') {
    if (!tracker.running) {
      showToast('Starting camera for Fullscreen AR...');
      startCameraDirect();
      return;
    }
    arBgCanvas.classList.remove('hidden');
    cameraPip.classList.add('hidden');
    engine.setARBackground(true);
    arModeBtn.classList.add('active');
    camViewBtn.textContent = 'Cam: AR Full';
    showToast('Fullscreen AR Camera ON', 'safe');
  } else if (nextView === 'pip') {
    arBgCanvas.classList.add('hidden');
    engine.setARBackground(false);
    arModeBtn.classList.remove('active');
    if (tracker.running) cameraPip.classList.remove('hidden');
    camViewBtn.textContent = 'Cam: PiP';
  } else {
    arBgCanvas.classList.add('hidden');
    cameraPip.classList.add('hidden');
    engine.setARBackground(false);
    arModeBtn.classList.remove('active');
    camViewBtn.textContent = 'Cam: Off';
  }
}

async function startCameraDirect() {
  try {
    await tracker.start();
    // Skip scan gate if already unlocked
    if (controlsUnlocked) {
      tracker.isCalibrating = false;
      tracker.isCalibrated = true;
      handModeActive = true;
      trackingPillText.textContent = 'HANDS LIVE';
      applyCameraView('ar');
    }
  } catch (err) {
    showToast(err.message || 'Camera unavailable');
  }
}

function unlockStudio(withCamera) {
  controlsUnlocked = true;
  scanGate.classList.add('hidden');
  studioHud.classList.remove('hidden');

  if (withCamera) {
    trackingPillText.textContent = 'HANDS CALIBRATED';
    applyCameraView('pip');
  } else {
    trackingPillText.textContent = 'MOUSE / DEMO MODE';
    applyCameraView('hidden');
  }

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
    gesturePillText.textContent = 'NO HAND';
    if (wasPinching) {
      engine.endStroke();
      engine.releaseGrab();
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

    if (h0.gesture === 'PINCH' && h1.gesture === 'PINCH') {
      const dist = Math.hypot(h0.position.x - h1.position.x, h0.position.y - h1.position.y);
      if (prevTwoHandDist !== null && Math.abs(dist - prevTwoHandDist) > 0.005) {
        engine.zoomByFactor(prevTwoHandDist / Math.max(0.05, dist));
      }
      prevTwoHandDist = dist;
      gesturePillText.textContent = '2-HAND ZOOM';
      if (wasPinching) {
        engine.endStroke();
        engine.releaseGrab();
        wasPinching = false;
      }
      return;
    }
  } else {
    engine.setCursor(1, null);
  }
  prevTwoHandDist = null;

  if (h0.gesture === 'PINCH') {
    prevPalmPos = null;
    if (engine.mode === 'draw') {
      if (!wasPinching) engine.startStroke();
      engine.addStrokePoint(worldPos0);
      gesturePillText.textContent = 'PINCH: DRAW';
    } else if (engine.mode === 'blocks') {
      engine.placeBlockOrShape(worldPos0, true);
      gesturePillText.textContent = 'PINCH: BLOCK';
    } else if (engine.mode === 'shapes') {
      engine.placeBlockOrShape(worldPos0, false);
      gesturePillText.textContent = 'PINCH: SHAPE';
    } else if (engine.mode === 'move') {
      const ok = engine.grabNear(worldPos0);
      gesturePillText.textContent = ok ? 'PINCH: MOVING' : 'PINCH: GRAB';
    } else if (engine.mode === 'erase') {
      engine.eraseNear(worldPos0, 1.25 * engine.size);
      gesturePillText.textContent = 'PINCH: ERASE';
    }
    wasPinching = true;
  } else if (h0.gesture === 'PEACE') {
    if (wasPinching) {
      engine.endStroke();
      engine.releaseGrab();
      engine.resetPlaceDebounce();
      wasPinching = false;
    }
    prevPalmPos = null;
    const now = performance.now();
    if (now - lastPeaceUndo > 900) {
      lastPeaceUndo = now;
      if (engine.undo()) showToast('Peace gesture: Undo!', 'safe');
    }
    gesturePillText.textContent = 'PEACE: UNDO';
  } else if (h0.gesture === 'FIST') {
    if (wasPinching) {
      engine.endStroke();
      engine.releaseGrab();
      engine.resetPlaceDebounce();
      wasPinching = false;
    }
    prevPalmPos = null;
    const removed = engine.eraseNear(worldPos0, 1.3 * engine.size);
    gesturePillText.textContent = removed ? 'FIST: ERASED!' : 'FIST: ERASE';
  } else if (h0.gesture === 'OPEN_PALM') {
    if (wasPinching) {
      engine.endStroke();
      engine.releaseGrab();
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
    gesturePillText.textContent = 'PALM: ORBIT';
  } else {
    if (wasPinching) {
      engine.endStroke();
      engine.releaseGrab();
      engine.resetPlaceDebounce();
      wasPinching = false;
    }
    prevPalmPos = null;
    gesturePillText.textContent = h0.gesture;
  }
}

// ---- SCAN GATE ----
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
    scanError.textContent = err.message || 'Camera access denied. Use Mouse / Demo Mode below.';
    scanError.classList.remove('hidden');
  }
});

skipScanBtn.addEventListener('click', () => {
  handModeActive = false;
  unlockStudio(false);
  showToast('Mouse / Demo Mode active — left-drag creates, right-drag orbits');
});

// ---- CAMERA / FULLSCREEN / PAUSE ----
arModeBtn.addEventListener('click', () => {
  applyCameraView(cameraView === 'ar' ? 'pip' : 'ar');
});

pipExpandBtn.addEventListener('click', () => applyCameraView('ar'));

camViewBtn.addEventListener('click', () => {
  if (cameraView === 'pip') applyCameraView('ar');
  else if (cameraView === 'ar') applyCameraView('hidden');
  else applyCameraView('pip');
});

pipToggleBtn.addEventListener('click', () => {
  const show = tracker.toggleVideo();
  showToast(show ? 'Camera video visible' : 'Pure skeleton wireframe mode');
});

function togglePauseHands() {
  handsPaused = !handsPaused;
  tracker.setPaused(handsPaused);
  pauseHandsBtn.classList.toggle('active', handsPaused);
  pauseHandsBtn.textContent = handsPaused ? 'Resume' : 'Pause';
  trackingPill.classList.toggle('paused', handsPaused);
  trackingPillText.textContent = handsPaused ? 'HANDS PAUSED' : (handModeActive ? 'HANDS LIVE' : 'MOUSE MODE');
  showToast(handsPaused ? 'Hand tracking paused' : 'Hand tracking resumed', handsPaused ? 'normal' : 'safe');
}
pauseHandsBtn.addEventListener('click', togglePauseHands);

fullscreenBtn.addEventListener('click', async () => {
  try {
    if (!document.fullscreenElement) {
      await document.documentElement.requestFullscreen();
      fullscreenBtn.textContent = '⛶ Exit';
    } else {
      await document.exitFullscreen();
      fullscreenBtn.textContent = '⛶ Full';
    }
  } catch (err) {
    showToast('Fullscreen blocked by browser');
  }
});

// ---- COLLAPSIBLE PANELS ----
const hudLeft = document.getElementById('hud-left');
const hudRight = document.getElementById('hud-right');
const toggleLeftBtn = document.getElementById('toggle-left-btn');
const toggleRightBtn = document.getElementById('toggle-right-btn');

toggleLeftBtn.addEventListener('click', () => {
  const c = hudLeft.classList.toggle('collapsed');
  toggleLeftBtn.classList.toggle('collapsed', c);
  toggleLeftBtn.textContent = c ? '▶' : '◀';
});

toggleRightBtn.addEventListener('click', () => {
  const c = hudRight.classList.toggle('collapsed');
  toggleRightBtn.classList.toggle('collapsed', c);
  toggleRightBtn.textContent = c ? '◀' : '▶';
});

// ---- UI STATE HELPERS ----
function setMode(mode) {
  engine.mode = mode;
  engine.releaseGrab();
  document.querySelectorAll('.mode-btn').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
  engine.updateGhostGeometry();
}

function setShape(shape) {
  engine.shape = shape;
  setMode('shapes');
  document.querySelectorAll('.shape-btn').forEach((b) => b.classList.toggle('active', b.dataset.shape === shape));
  engine.updateGhostGeometry();
}

function setMaterial(mat) {
  engine.materialType = mat;
  document.querySelectorAll('.mat-btn').forEach((b) => b.classList.toggle('active', b.dataset.material === mat));
}

function setColor(hex) {
  engine.color = hex;
  document.getElementById('custom-color').value = hex;
  document.querySelectorAll('.swatch').forEach((b) => {
    b.classList.toggle('active', b.dataset.color.toLowerCase() === hex.toLowerCase());
  });
  engine.updateGhostGeometry();
}

function setSymmetry(sym) {
  engine.symmetry = sym;
  document.querySelectorAll('.sym-btn').forEach((b) => b.classList.toggle('active', b.dataset.sym === sym));
  showToast(`Symmetry: ${sym === 'none' ? 'Off' : sym.toUpperCase()}`);
}

document.querySelectorAll('.mode-btn').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
document.querySelectorAll('.shape-btn').forEach((b) => b.addEventListener('click', () => setShape(b.dataset.shape)));
document.querySelectorAll('.mat-btn').forEach((b) => b.addEventListener('click', () => setMaterial(b.dataset.material)));
document.querySelectorAll('.sym-btn').forEach((b) => b.addEventListener('click', () => setSymmetry(b.dataset.sym)));
document.querySelectorAll('.swatch').forEach((b) => b.addEventListener('click', () => setColor(b.dataset.color)));
document.querySelectorAll('.light-btn').forEach((b) => {
  b.addEventListener('click', () => {
    document.querySelectorAll('.light-btn').forEach((x) => x.classList.toggle('active', x === b));
    engine.applyLighting(b.dataset.light);
    showToast(`Lighting: ${b.textContent}`);
  });
});

document.getElementById('custom-color').addEventListener('input', (e) => setColor(e.target.value));

// Sliders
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

const smoothSlider = document.getElementById('smooth-slider');
const smoothValue = document.getElementById('smooth-value');
smoothSlider.addEventListener('input', () => {
  const v = parseFloat(smoothSlider.value);
  tracker.setSmoothing(v);
  smoothValue.textContent = `${Math.round(v * 100)}%`;
});

const pinchSlider = document.getElementById('pinch-slider');
const pinchValue = document.getElementById('pinch-value');
pinchSlider.addEventListener('input', () => {
  const v = parseFloat(pinchSlider.value);
  tracker.setPinchSensitivity(v);
  pinchValue.textContent = v.toFixed(2);
});

const ardimSlider = document.getElementById('ardim-slider');
const ardimValue = document.getElementById('ardim-value');
ardimSlider.addEventListener('input', () => {
  const v = parseFloat(ardimSlider.value);
  tracker.arDimOpacity = v;
  ardimValue.textContent = `${Math.round(v * 100)}%`;
});

document.getElementById('snap-toggle').addEventListener('change', (e) => {
  engine.snapToGrid = e.target.checked;
});
document.getElementById('spin-toggle').addEventListener('change', (e) => {
  engine.autoSpin = e.target.checked;
});

// Action buttons
document.getElementById('undo-btn').addEventListener('click', () => { if (!engine.undo()) showToast('Nothing to undo'); });
document.getElementById('redo-btn').addEventListener('click', () => { if (!engine.redo()) showToast('Nothing to redo'); });
document.getElementById('reset-cam-btn').addEventListener('click', () => engine.resetCamera());
document.getElementById('clear-btn').addEventListener('click', () => { engine.clearScene(); showToast('Scene cleared'); });
document.getElementById('snapshot-btn').addEventListener('click', () => {
  engine.captureSnapshot(arBgCanvas);
  showToast('Snapshot PNG saved!', 'safe');
});

document.getElementById('rescan-btn').addEventListener('click', () => {
  studioHud.classList.add('hidden');
  cameraPip.classList.add('hidden');
  arBgCanvas.classList.add('hidden');
  engine.setARBackground(false);
  scanGate.classList.remove('hidden');
  scanProgressRing.classList.remove('complete');
  scanProgressRing.style.strokeDashoffset = String(RING_CIRCUMFERENCE);
  scanPercent.textContent = '0%';
  scanPercent.style.color = '#00f0ff';
  scanLine.classList.add('active');
  startScanBtn.disabled = false;
  startScanBtn.textContent = 'Start Safe Hand Scan';
  if (tracker.running) tracker.beginCalibration();
});

// Dropdowns (Templates & Export)
const templatesBtn = document.getElementById('templates-btn');
const templatesMenu = document.getElementById('templates-menu');
const exportBtn = document.getElementById('export-btn');
const exportMenu = document.getElementById('export-menu');

templatesBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  exportMenu.classList.add('hidden');
  templatesMenu.classList.toggle('hidden');
});
exportBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  templatesMenu.classList.add('hidden');
  exportMenu.classList.toggle('hidden');
});
document.addEventListener('click', () => {
  templatesMenu.classList.add('hidden');
  exportMenu.classList.add('hidden');
});

templatesMenu.querySelectorAll('button').forEach((btn) => {
  btn.addEventListener('click', () => {
    engine.loadTemplate(btn.dataset.template);
    showToast(`Loaded: ${btn.textContent}`, 'safe');
  });
});

exportMenu.querySelectorAll('button').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const act = btn.dataset.export;
    if (act === 'glb') {
      try { await engine.exportGLB(); showToast('.GLB downloaded!', 'safe'); }
      catch (err) { showToast('Export failed: ' + err.message); }
    } else if (act === 'obj') {
      engine.exportOBJ();
      showToast('.OBJ downloaded!', 'safe');
    } else if (act === 'save') {
      showToast(`Saved ${engine.saveLocal()} items locally`, 'safe');
    } else if (act === 'load') {
      const n = engine.loadLocal();
      showToast(n > 0 ? `Loaded ${n} items` : 'No saved creation found');
    }
  });
});

// Help modal
const helpModal = document.getElementById('help-modal');
document.getElementById('help-btn').addEventListener('click', () => helpModal.classList.remove('hidden'));
document.getElementById('close-help-btn').addEventListener('click', () => helpModal.classList.add('hidden'));
helpModal.addEventListener('click', (e) => { if (e.target === helpModal) helpModal.classList.add('hidden'); });

// Voice commands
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
      else if (cmd.value === 'demo') engine.loadTemplate('citadel');
      else if (cmd.value === 'ar') applyCameraView(cameraView === 'ar' ? 'pip' : 'ar');
    }
  },
  (active, message) => {
    voiceBtn.classList.toggle('active', active);
    showToast(message, active ? 'safe' : 'normal');
  }
);
voiceBtn.addEventListener('click', () => voice.toggle());

// Mouse fallback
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
  } else if (engine.mode === 'move') {
    engine.grabNear(worldPos);
  } else if (engine.mode === 'erase') {
    engine.eraseNear(worldPos, 1.3 * engine.size);
  }
});

sceneCanvas.addEventListener('pointermove', (e) => {
  if (!controlsUnlocked) return;
  const worldPos = engine.getPointerWorldPos(e.clientX, e.clientY);
  if (!handModeActive) engine.showGhost(worldPos);
  if (!mouseCreating) return;
  if (engine.mode === 'draw') engine.addStrokePoint(worldPos);
  else if (engine.mode === 'blocks') engine.placeBlockOrShape(worldPos, true);
  else if (engine.mode === 'move') engine.grabNear(worldPos);
  else if (engine.mode === 'erase') engine.eraseNear(worldPos, 1.3 * engine.size);
});

window.addEventListener('pointerup', () => {
  if (!mouseCreating) return;
  mouseCreating = false;
  engine.endStroke();
  engine.releaseGrab();
  engine.resetPlaceDebounce();
});

sceneCanvas.addEventListener('contextmenu', (e) => e.preventDefault());

// Keyboard shortcuts
window.addEventListener('keydown', (e) => {
  if (!controlsUnlocked) return;
  if (e.code === 'Space') {
    e.preventDefault();
    togglePauseHands();
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    engine.undo();
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
    e.preventDefault();
    engine.redo();
  } else if (e.key === '1') setMode('draw');
  else if (e.key === '2') setMode('blocks');
  else if (e.key === '3') setMode('shapes');
  else if (e.key === '4') setMode('move');
  else if (e.key === '5') setMode('erase');
});
