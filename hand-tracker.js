/**
 * hand-tracker.js
 * Privacy-safe client-side hand skeleton tracking via MediaPipe Hands.
 *
 * SAFETY GUARANTEE:
 * - Never reads, extracts, or stores fingerprints or skin textures.
 * - Never saves images or sends any camera data over the network.
 * - Only processes 21 normalized 3D joint coordinates (knuckles & fingertips)
 *   in browser RAM to calibrate palm span and recognize air gestures.
 */

const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],       // Thumb
  [0, 5], [5, 6], [6, 7], [7, 8],       // Index
  [5, 9], [9, 10], [10, 11], [11, 12],  // Middle
  [9, 13], [13, 14], [14, 15], [15, 16],// Ring
  [13, 17], [0, 17], [17, 18], [18, 19], [19, 20] // Pinky
];

function dist2D(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function isFingerExtended(lm, tipIdx, pipIdx, wristIdx = 0) {
  return dist2D(lm[tipIdx], lm[wristIdx]) > dist2D(lm[pipIdx], lm[wristIdx]) * 1.12;
}

export class HandTracker {
  constructor(options) {
    this.video = options.video;
    this.scanCanvas = options.scanCanvas;
    this.pipCanvas = options.pipCanvas;
    this.onCalibrationProgress = options.onCalibrationProgress || (() => {});
    this.onCalibrated = options.onCalibrated || (() => {});
    this.onHandsFrame = options.onHandsFrame || (() => {});
    this.onError = options.onError || (() => {});

    this.hands = null;
    this.stream = null;
    this.running = false;
    this.rafId = null;

    this.isCalibrating = false;
    this.isCalibrated = false;
    this.calibrationSamples = [];
    this.requiredSamples = 42;
    this.palmSpan = 0.22;
    this.pinchRatioThreshold = 0.36;

    this.showVideoInPip = true;
    this.smoothed = [null, null];
  }

  async start() {
    if (!window.Hands) {
      throw new Error('MediaPipe Hands library failed to load. Check internet connection or use Mouse Mode.');
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('Webcam API is not available in this browser context. Use HTTPS or Mouse Mode.');
    }

    this.stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: 'user',
        width: { ideal: 640 },
        height: { ideal: 480 }
      },
      audio: false
    });

    this.video.srcObject = this.stream;
    await this.video.play();

    this.hands = new window.Hands({
      locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/hands@0.4.1675469240/${file}`
    });

    this.hands.setOptions({
      maxNumHands: 2,
      modelComplexity: 1,
      minDetectionConfidence: 0.65,
      minTrackingConfidence: 0.6
    });

    this.hands.onResults((results) => this.handleResults(results));

    this.running = true;
    this.beginCalibration();
    this.loop();
  }

  beginCalibration() {
    this.isCalibrating = true;
    this.isCalibrated = false;
    this.calibrationSamples = [];
    this.onCalibrationProgress(0, null, 'Show open hand');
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

  togglePipVideo() {
    this.showVideoInPip = !this.showVideoInPip;
    return this.showVideoInPip;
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

  handleResults(results) {
    const multi = results.multiHandLandmarks || [];
    const targetCanvas = this.isCalibrating ? this.scanCanvas : this.pipCanvas;
    const drawVideo = this.isCalibrating ? true : this.showVideoInPip;
    this.drawOverlay(targetCanvas, multi, drawVideo);

    // Build processed hand states from 21 joint landmarks only
    const parsedHands = multi.slice(0, 2).map((lm, idx) => {
      const span = Math.max(0.08, dist2D(lm[0], lm[9]));
      const thumbTip = lm[4];
      const indexTip = lm[8];
      const pinchDist = dist2D(thumbTip, indexTip);
      const pinchRatio = pinchDist / span;

      const idxExt = isFingerExtended(lm, 8, 6);
      const midExt = isFingerExtended(lm, 12, 10);
      const rngExt = isFingerExtended(lm, 16, 14);
      const pnkExt = isFingerExtended(lm, 20, 18);

      let gesture = 'IDLE';
      if (pinchRatio < this.pinchRatioThreshold) {
        gesture = 'PINCH';
      } else if (!idxExt && !midExt && !rngExt && !pnkExt) {
        gesture = 'FIST';
      } else if (idxExt && midExt && rngExt && pnkExt) {
        gesture = 'OPEN_PALM';
      } else if (idxExt && !midExt && !rngExt && !pnkExt) {
        gesture = 'POINT';
      }

      // Cursor anchor: midpoint between thumb & index when pinching, else index tip
      const rawX = gesture === 'PINCH' ? (thumbTip.x + indexTip.x) * 0.5 : indexTip.x;
      const rawY = gesture === 'PINCH' ? (thumbTip.y + indexTip.y) * 0.5 : indexTip.y;
      // Estimate depth from palm span relative to calibrated baseline
      const rawZ = (span - this.palmSpan) / this.palmSpan;

      // Mirror X so moving right in real life moves right on screen
      const mirroredX = 1 - rawX;
      const prev = this.smoothed[idx] || { x: mirroredX, y: rawY, z: rawZ };
      const alpha = 0.36;
      const smoothPos = {
        x: prev.x + (mirroredX - prev.x) * alpha,
        y: prev.y + (rawY - prev.y) * alpha,
        z: prev.z + (rawZ - prev.z) * alpha
      };
      this.smoothed[idx] = smoothPos;

      return {
        index: idx,
        landmarks: lm,
        palmSpan: span,
        pinchRatio,
        gesture,
        position: smoothPos // x: 0..1, y: 0..1, z: ~-0.6..+0.6
      };
    });

    if (multi.length < 2) this.smoothed[1] = null;
    if (multi.length < 1) this.smoothed[0] = null;

    // Calibration gate logic (strictly joint geometry — zero fingerprints)
    if (this.isCalibrating) {
      if (parsedHands.length > 0) {
        const primary = parsedHands[0];
        this.calibrationSamples.push(primary.palmSpan);
        const progress = Math.min(1, this.calibrationSamples.length / this.requiredSamples);
        this.onCalibrationProgress(progress, primary.palmSpan, 'Calibrating joints...');

        if (this.calibrationSamples.length >= this.requiredSamples) {
          const avgSpan =
            this.calibrationSamples.reduce((sum, v) => sum + v, 0) / this.calibrationSamples.length;
          this.palmSpan = Math.max(0.11, Math.min(0.45, avgSpan));
          this.pinchRatioThreshold = 0.36;
          this.isCalibrating = false;
          this.isCalibrated = true;
          this.onCalibrated({
            palmSpan: this.palmSpan,
            pinchThreshold: this.pinchRatioThreshold,
            handsDetected: parsedHands.length
          });
        }
      } else {
        const progress = Math.min(1, this.calibrationSamples.length / this.requiredSamples);
        this.onCalibrationProgress(progress, null, 'Place hand in view');
      }
      return;
    }

    this.onHandsFrame(parsedHands);
  }

  drawOverlay(canvas, multiLandmarks, drawVideo) {
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;

    ctx.save();
    ctx.clearRect(0, 0, w, h);

    // Mirror drawing horizontally
    ctx.translate(w, 0);
    ctx.scale(-1, 1);

    if (drawVideo && this.video.readyState >= 2) {
      ctx.globalAlpha = 0.42;
      ctx.drawImage(this.video, 0, 0, w, h);
      ctx.globalAlpha = 1;
      // Subtle cyan holographic tint
      ctx.fillStyle = 'rgba(2, 16, 30, 0.42)';
      ctx.fillRect(0, 0, w, h);
    } else {
      ctx.fillStyle = '#030a18';
      ctx.fillRect(0, 0, w, h);
      // Grid lines when video hidden
      ctx.strokeStyle = 'rgba(0, 240, 255, 0.08)';
      ctx.lineWidth = 1;
      for (let x = 0; x < w; x += 24) {
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
      }
      for (let y = 0; y < h; y += 24) {
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
      }
    }

    // Draw 21 joint landmarks & skeleton bones ONLY (no texture/ridge processing)
    for (const lm of multiLandmarks) {
      ctx.strokeStyle = this.isCalibrating ? '#00e599' : '#00f0ff';
      ctx.lineWidth = 2;
      ctx.shadowColor = this.isCalibrating ? '#00e599' : '#00f0ff';
      ctx.shadowBlur = 8;

      for (const [a, b] of HAND_CONNECTIONS) {
        ctx.beginPath();
        ctx.moveTo(lm[a].x * w, lm[a].y * h);
        ctx.lineTo(lm[b].x * w, lm[b].y * h);
        ctx.stroke();
      }

      // Draw joints as clean circles
      ctx.shadowBlur = 4;
      for (let i = 0; i < lm.length; i++) {
        const isTip = i === 4 || i === 8 || i === 12 || i === 16 || i === 20;
        ctx.fillStyle = isTip ? '#ffaa2b' : '#eafaff';
        ctx.beginPath();
        ctx.arc(lm[i].x * w, lm[i].y * h, isTip ? 3.8 : 2.3, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();
  }
}
