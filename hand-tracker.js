/**
 * hand-tracker.js (v2 — High Reliability & AR Support)
 * Privacy-safe client-side hand skeleton tracking via MediaPipe Hands.
 *
 * SAFETY GUARANTEE:
 * - Never reads, extracts, or stores fingerprints or skin textures.
 * - Never saves images or sends any camera data over the network.
 * - Only processes 21 normalized 3D joint coordinates (knuckles & fingertips)
 *   in browser RAM to calibrate palm span and recognize air gestures.
 */

const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],        // Thumb
  [0, 5], [5, 6], [6, 7], [7, 8],        // Index
  [5, 9], [9, 10], [10, 11], [11, 12],   // Middle
  [9, 13], [13, 14], [14, 15], [15, 16], // Ring
  [13, 17], [0, 17], [17, 18], [18, 19], [19, 20] // Pinky
];

function dist2D(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function isFingerExtended(lm, tipIdx, pipIdx, mcpIdx, wristIdx = 0) {
  const tipDist = dist2D(lm[tipIdx], lm[wristIdx]);
  const pipDist = dist2D(lm[pipIdx], lm[wristIdx]);
  const mcpDist = dist2D(lm[mcpIdx], lm[wristIdx]);
  return tipDist > pipDist * 1.09 && tipDist > mcpDist * 1.24;
}

/**
 * Simple adaptive exponential smoother (fast response when moving quickly,
 * rock-steady damping when holding hand still to place blocks or draw).
 */
class AdaptiveSmoother {
  constructor() {
    this.prev = null;
  }

  reset() {
    this.prev = null;
  }

  update(val, strength = 0.55) {
    // strength: 0.1 (very snappy) .. 0.9 (very smooth)
    if (!this.prev) {
      this.prev = { ...val };
      return { ...val };
    }
    const speed = Math.hypot(val.x - this.prev.x, val.y - this.prev.y);
    // Boost alpha dynamically on larger movements so fast strokes stay responsive
    const baseAlpha = Math.max(0.14, Math.min(0.85, 1 - strength));
    const adaptiveAlpha = Math.min(0.88, baseAlpha + speed * 3.8);

    this.prev = {
      x: this.prev.x + (val.x - this.prev.x) * adaptiveAlpha,
      y: this.prev.y + (val.y - this.prev.y) * adaptiveAlpha,
      z: this.prev.z + (val.z - this.prev.z) * (adaptiveAlpha * 0.7)
    };
    return { ...this.prev };
  }
}

export class HandTracker {
  constructor(options) {
    this.video = options.video;
    this.scanCanvas = options.scanCanvas;
    this.pipCanvas = options.pipCanvas;
    this.arCanvas = options.arCanvas;
    this.onCalibrationProgress = options.onCalibrationProgress || (() => {});
    this.onCalibrated = options.onCalibrated || (() => {});
    this.onHandsFrame = options.onHandsFrame || (() => {});

    this.hands = null;
    this.stream = null;
    this.running = false;
    this.paused = false;
    this.rafId = null;

    this.isCalibrating = false;
    this.isCalibrated = false;
    this.calibrationSamples = [];
    this.requiredSamples = 36;
    this.palmSpan = 0.22;

    // Tunable reliability controls
    this.pinchEnterRatio = 0.34;
    this.pinchExitRatio = 0.44; // Hysteresis prevents accidental pinch flicker
    this.smoothingStrength = 0.58;
    this.depthSensitivity = 1.0;

    // Camera display mode: 'pip' | 'ar' | 'hidden'
    this.cameraView = 'pip';
    this.showVideo = true; // false = pure skeleton wireframe
    this.arDimOpacity = 0.32;

    // Per-hand adaptive state
    this.smoothers = [new AdaptiveSmoother(), new AdaptiveSmoother()];
    this.pinchStates = [false, false];
    this.gestureHistory = [[], []]; // Debounce buffer (majority vote over 4 frames)
    this.lastGesture = ['IDLE', 'IDLE'];
  }

  async start() {
    if (!window.Hands) {
      throw new Error('MediaPipe Hands library failed to load. Check internet connection or use Mouse Mode.');
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('Webcam API is not available in this browser context. Use HTTPS or Mouse Mode.');
    }

    if (!this.stream) {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 1280 },
          height: { ideal: 720 }
        },
        audio: false
      });
      this.video.srcObject = this.stream;
      await this.video.play();
    }

    if (!this.hands) {
      this.hands = new window.Hands({
        locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/hands@0.4.1675469240/${file}`
      });
      this.hands.setOptions({
        maxNumHands: 2,
        modelComplexity: 1,
        minDetectionConfidence: 0.68,
        minTrackingConfidence: 0.62
      });
      this.hands.onResults((results) => this.handleResults(results));
    }

    this.running = true;
    this.paused = false;
    this.beginCalibration();
    this.loop();
  }

  beginCalibration() {
    this.isCalibrating = true;
    this.isCalibrated = false;
    this.calibrationSamples = [];
    this.smoothers.forEach((s) => s.reset());
    this.onCalibrationProgress(0, null, 'Show open hand');
  }

  setPaused(paused) {
    this.paused = paused;
    if (paused) {
      this.pinchStates = [false, false];
      this.onHandsFrame([], { paused: true });
    }
  }

  setCameraView(view) {
    this.cameraView = view; // 'pip' | 'ar' | 'hidden'
    if (view !== 'ar' && this.arCanvas) {
      const ctx = this.arCanvas.getContext('2d');
      ctx.clearRect(0, 0, this.arCanvas.width, this.arCanvas.height);
    }
  }

  setPinchSensitivity(val) {
    // val: 0.22 (strict/tight pinch) .. 0.48 (easy/wide pinch)
    this.pinchEnterRatio = Math.max(0.22, Math.min(0.48, val));
    this.pinchExitRatio = this.pinchEnterRatio + 0.1;
  }

  setSmoothing(val) {
    this.smoothingStrength = Math.max(0.1, Math.min(0.88, val));
  }

  toggleVideo() {
    this.showVideo = !this.showVideo;
    return this.showVideo;
  }

  stop() {
    this.running = false;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
  }

  async loop() {
    if (!this.running) return;
    try {
      if (this.video.readyState >= 2 && this.hands) {
        await this.hands.send({ image: this.video });
      }
    } catch (err) {
      console.warn('Hand frame skipped:', err);
    }
    this.rafId = requestAnimationFrame(() => this.loop());
  }

  stabilizeGesture(idx, rawGesture) {
    const hist = this.gestureHistory[idx];
    hist.push(rawGesture);
    if (hist.length > 5) hist.shift();

    // Pinch gets priority for fast, crisp response (already protected by hysteresis)
    if (rawGesture === 'PINCH') {
      const pinchCount = hist.filter((g) => g === 'PINCH').length;
      if (pinchCount >= 2) {
        this.lastGesture[idx] = 'PINCH';
        return 'PINCH';
      }
    }

    // Majority vote for non-pinch gestures to prevent flicker
    const counts = {};
    for (const g of hist) counts[g] = (counts[g] || 0) + 1;
    let best = this.lastGesture[idx];
    let bestCount = 0;
    for (const [g, c] of Object.entries(counts)) {
      if (c > bestCount) {
        bestCount = c;
        best = g;
      }
    }
    if (bestCount >= 3) this.lastGesture[idx] = best;
    return this.lastGesture[idx];
  }

  handleResults(results) {
    const multi = results.multiHandLandmarks || [];
    const multiHandedness = results.multiHandedness || [];

    // Draw camera / skeleton overlays
    if (this.isCalibrating) {
      this.drawOverlay(this.scanCanvas, multi, true, false);
    } else if (this.cameraView === 'ar') {
      this.drawOverlay(this.arCanvas, multi, this.showVideo, true);
    } else if (this.cameraView === 'pip') {
      this.drawOverlay(this.pipCanvas, multi, this.showVideo, false);
    }

    if (this.paused && !this.isCalibrating) {
      return;
    }

    const parsedHands = multi.slice(0, 2).map((lm, idx) => {
      const span = Math.max(0.08, dist2D(lm[0], lm[9]));
      const thumbTip = lm[4];
      const indexTip = lm[8];
      const pinchDist = dist2D(thumbTip, indexTip);
      const pinchRatio = pinchDist / span;

      const idxExt = isFingerExtended(lm, 8, 6, 5);
      const midExt = isFingerExtended(lm, 12, 10, 9);
      const rngExt = isFingerExtended(lm, 16, 14, 13);
      const pnkExt = isFingerExtended(lm, 20, 18, 17);

      // Hysteresis pinch detection
      const wasPinched = this.pinchStates[idx];
      const isPinched = wasPinched
        ? pinchRatio < this.pinchExitRatio
        : pinchRatio < this.pinchEnterRatio;
      this.pinchStates[idx] = isPinched;

      let rawGesture = 'IDLE';
      if (isPinched) {
        rawGesture = 'PINCH';
      } else if (!idxExt && !midExt && !rngExt && !pnkExt) {
        rawGesture = 'FIST';
      } else if (idxExt && midExt && !rngExt && !pnkExt) {
        rawGesture = 'PEACE'; // Quick undo trigger
      } else if (idxExt && midExt && rngExt && pnkExt) {
        rawGesture = 'OPEN_PALM';
      } else if (idxExt && !midExt && !rngExt && !pnkExt) {
        rawGesture = 'POINT';
      }

      const gesture = this.stabilizeGesture(idx, rawGesture);

      // Anchor point: thumb-index midpoint when pinching, index tip when pointing, palm center when orbiting
      let rawX = indexTip.x;
      let rawY = indexTip.y;
      if (gesture === 'PINCH') {
        rawX = (thumbTip.x + indexTip.x) * 0.5;
        rawY = (thumbTip.y + indexTip.y) * 0.5;
      } else if (gesture === 'OPEN_PALM') {
        rawX = lm[9].x;
        rawY = lm[9].y;
      }
      const rawZ = ((span - this.palmSpan) / this.palmSpan) * this.depthSensitivity;

      // Mirror X so hand movement matches screen intuitively
      const smoothPos = this.smoothers[idx].update(
        { x: 1 - rawX, y: rawY, z: rawZ },
        this.smoothingStrength
      );

      const confidence = multiHandedness[idx]?.score ?? 0.9;

      return {
        index: idx,
        landmarks: lm,
        palmSpan: span,
        pinchRatio,
        confidence,
        gesture,
        rawGesture,
        position: smoothPos
      };
    });

    if (multi.length < 2) {
      this.smoothers[1].reset();
      this.pinchStates[1] = false;
      this.gestureHistory[1] = [];
    }
    if (multi.length < 1) {
      this.smoothers[0].reset();
      this.pinchStates[0] = false;
      this.gestureHistory[0] = [];
    }

    // Calibration gate logic (strictly joint geometry — zero fingerprints)
    if (this.isCalibrating) {
      if (parsedHands.length > 0) {
        const primary = parsedHands[0];
        this.calibrationSamples.push(primary.palmSpan);
        const progress = Math.min(1, this.calibrationSamples.length / this.requiredSamples);
        this.onCalibrationProgress(progress, primary.palmSpan, 'Calibrating joints...');

        if (this.calibrationSamples.length >= this.requiredSamples) {
          const sorted = [...this.calibrationSamples].sort((a, b) => a - b);
          // Median palm span resists outlier frames
          const medianSpan = sorted[Math.floor(sorted.length / 2)];
          this.palmSpan = Math.max(0.11, Math.min(0.45, medianSpan));
          this.isCalibrating = false;
          this.isCalibrated = true;
          this.onCalibrated({
            palmSpan: this.palmSpan,
            pinchThreshold: this.pinchEnterRatio,
            handsDetected: parsedHands.length
          });
        }
      } else {
        const progress = Math.min(1, this.calibrationSamples.length / this.requiredSamples);
        this.onCalibrationProgress(progress, null, 'Place hand in view');
      }
      return;
    }

    this.onHandsFrame(parsedHands, { paused: false });
  }

  drawOverlay(canvas, multiLandmarks, drawVideo, isFullscreenAR) {
    if (!canvas) return;
    if (isFullscreenAR) {
      const targetW = window.innerWidth;
      const targetH = window.innerHeight;
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
    }

    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;

    ctx.save();
    ctx.clearRect(0, 0, w, h);

    // Mirror horizontally
    ctx.translate(w, 0);
    ctx.scale(-1, 1);

    if (drawVideo && this.video.readyState >= 2) {
      // Aspect-fill (object-fit: cover) for fullscreen AR so webcam never stretches
      const vw = this.video.videoWidth || 640;
      const vh = this.video.videoHeight || 480;
      const scale = Math.max(w / vw, h / vh);
      const dw = vw * scale;
      const dh = vh * scale;
      const dx = (w - dw) / 2;
      const dy = (h - dh) / 2;

      ctx.globalAlpha = isFullscreenAR ? 0.92 : 0.45;
      ctx.drawImage(this.video, dx, dy, dw, dh);
      ctx.globalAlpha = 1;

      // Subtle dark holographic tint for crisp 3D contrast in AR mode
      ctx.fillStyle = isFullscreenAR
        ? `rgba(4, 12, 26, ${this.arDimOpacity})`
        : 'rgba(2, 16, 30, 0.38)';
      ctx.fillRect(0, 0, w, h);

      // Compute landmark coordinate mapper matching cover crop
      this._drawSkeletons(ctx, multiLandmarks, (nx, ny) => [dx + nx * dw, dy + ny * dh], isFullscreenAR);
    } else {
      ctx.fillStyle = isFullscreenAR ? 'rgba(4, 9, 20, 0.95)' : '#030a18';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = 'rgba(0, 240, 255, 0.08)';
      ctx.lineWidth = 1;
      const step = isFullscreenAR ? 48 : 24;
      for (let x = 0; x < w; x += step) {
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
      }
      for (let y = 0; y < h; y += step) {
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
      }
      this._drawSkeletons(ctx, multiLandmarks, (nx, ny) => [nx * w, ny * h], isFullscreenAR);
    }

    ctx.restore();
  }

  _drawSkeletons(ctx, multiLandmarks, mapFn, isFullscreenAR) {
    for (let hIdx = 0; hIdx < multiLandmarks.length; hIdx++) {
      const lm = multiLandmarks[hIdx];
      const gesture = this.lastGesture[hIdx] || 'IDLE';
      let color = this.isCalibrating ? '#00e599' : '#00f0ff';
      if (gesture === 'PINCH') color = '#ffaa2b';
      else if (gesture === 'FIST') color = '#ff4769';
      else if (gesture === 'PEACE') color = '#a855f7';

      ctx.strokeStyle = color;
      ctx.lineWidth = isFullscreenAR ? 2.6 : 2;
      ctx.shadowColor = color;
      ctx.shadowBlur = isFullscreenAR ? 10 : 7;

      for (const [a, b] of HAND_CONNECTIONS) {
        const [x1, y1] = mapFn(lm[a].x, lm[a].y);
        const [x2, y2] = mapFn(lm[b].x, lm[b].y);
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      }

      // Draw joints as clean circles
      ctx.shadowBlur = 4;
      for (let i = 0; i < lm.length; i++) {
        const [px, py] = mapFn(lm[i].x, lm[i].y);
        const isTip = i === 4 || i === 8 || i === 12 || i === 16 || i === 20;
        ctx.fillStyle = isTip ? '#ffaa2b' : '#eafaff';
        ctx.beginPath();
        ctx.arc(px, py, isTip ? (isFullscreenAR ? 5.2 : 3.8) : (isFullscreenAR ? 3 : 2.2), 0, Math.PI * 2);
        ctx.fill();
      }

      // Draw crisp pinch ring indicator right between thumb & index tip
      if (gesture === 'PINCH') {
        const [tx, ty] = mapFn(lm[4].x, lm[4].y);
        const [ix, iy] = mapFn(lm[8].x, lm[8].y);
        ctx.strokeStyle = '#ffaa2b';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc((tx + ix) * 0.5, (ty + iy) * 0.5, isFullscreenAR ? 16 : 10, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  }
}
