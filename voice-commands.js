/**
 * voice-commands.js
 * Optional hands-free voice command controller using the browser's Web Speech API.
 */

export class VoiceController {
  constructor(onCommand, onStatusChange) {
    this.onCommand = onCommand || (() => {});
    this.onStatusChange = onStatusChange || (() => {});
    this.recognition = null;
    this.active = false;

    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    this.supported = Boolean(SpeechRecognition);

    if (this.supported) {
      this.recognition = new SpeechRecognition();
      this.recognition.continuous = true;
      this.recognition.interimResults = false;
      this.recognition.lang = 'en-US';

      this.recognition.onresult = (event) => {
        const last = event.results[event.results.length - 1];
        if (!last || !last[0]) return;
        const transcript = last[0].transcript.trim().toLowerCase();
        this.parseTranscript(transcript);
      };

      this.recognition.onerror = (event) => {
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          this.active = false;
          this.onStatusChange(false, 'Microphone permission denied');
        }
      };

      this.recognition.onend = () => {
        if (this.active) {
          try {
            this.recognition.start();
          } catch (_) {
            // ignore restart race
          }
        }
      };
    }
  }

  toggle() {
    if (!this.supported) {
      this.onStatusChange(false, 'Voice commands require Chrome, Edge, or Safari');
      return false;
    }

    if (this.active) {
      this.active = false;
      this.recognition.stop();
      this.onStatusChange(false, 'Voice commands off');
      return false;
    } else {
      try {
        this.active = true;
        this.recognition.start();
        this.onStatusChange(true, 'Listening for voice commands...');
        return true;
      } catch (err) {
        this.active = false;
        this.onStatusChange(false, 'Could not start microphone');
        return false;
      }
    }
  }

  parseTranscript(text) {
    const colorMap = {
      cyan: '#00f0ff',
      blue: '#3b82f6',
      red: '#ff3b6b',
      green: '#00e599',
      amber: '#ffaa2b',
      orange: '#ff8c2b',
      gold: '#fde047',
      yellow: '#fde047',
      purple: '#8b5cf6',
      violet: '#8b5cf6',
      pink: '#ff5fb2',
      white: '#e2e8f0',
      silver: '#cbd5e1',
      brown: '#b47b4e',
      grey: '#64748b',
      gray: '#64748b'
    };

    // Actions
    if (text.includes('undo')) return this.onCommand({ type: 'action', value: 'undo', label: 'Undo' });
    if (text.includes('redo')) return this.onCommand({ type: 'action', value: 'redo', label: 'Redo' });
    if (text.includes('clear')) return this.onCommand({ type: 'action', value: 'clear', label: 'Clear Scene' });
    if (text.includes('save')) return this.onCommand({ type: 'action', value: 'save', label: 'Saved Locally' });
    if (text.includes('load')) return this.onCommand({ type: 'action', value: 'load', label: 'Loaded Scene' });
    if (text.includes('export') || text.includes('download')) {
      return this.onCommand({ type: 'action', value: 'export-glb', label: 'Exporting .GLB' });
    }
    if (text.includes('reset view') || text.includes('reset camera')) {
      return this.onCommand({ type: 'action', value: 'reset-cam', label: 'Camera Reset' });
    }
    if (text.includes('demo') || text.includes('starter') || text.includes('castle') || text.includes('citadel')) {
      return this.onCommand({ type: 'action', value: 'demo', label: 'Starter Build Loaded' });
    }
    if (text.includes('camera') || text.includes('fullscreen') || text.includes('ar mode')) {
      return this.onCommand({ type: 'action', value: 'ar', label: 'Toggle AR Camera' });
    }

    // Modes
    if (text.includes('draw') || text.includes('paint') || text.includes('ribbon')) {
      return this.onCommand({ type: 'mode', value: 'draw', label: 'Mode: Draw' });
    }
    if (text.includes('block') || text.includes('voxel') || text.includes('building')) {
      return this.onCommand({ type: 'mode', value: 'blocks', label: 'Mode: Blocks' });
    }
    if (text.includes('move') || text.includes('grab') || text.includes('drag')) {
      return this.onCommand({ type: 'mode', value: 'move', label: 'Mode: Move' });
    }
    if (text.includes('erase') || text.includes('delete')) {
      return this.onCommand({ type: 'mode', value: 'erase', label: 'Mode: Erase' });
    }

    // Shapes (auto-switches to shapes mode)
    const shapes = ['sphere', 'ball', 'cylinder', 'cone', 'torus', 'ring', 'pyramid', 'arch', 'crystal', 'knot', 'wedge', 'stairs', 'cube', 'box'];
    for (const s of shapes) {
      if (text.includes(s)) {
        const mapped = s === 'ball' ? 'sphere' : s === 'ring' ? 'torus' : s === 'cube' ? 'box' : s;
        return this.onCommand({ type: 'shape', value: mapped, label: `Shape: ${mapped}` });
      }
    }
    if (text.includes('shape')) {
      return this.onCommand({ type: 'mode', value: 'shapes', label: 'Mode: Shapes' });
    }

    // Materials
    const materials = ['neon', 'glow', 'hologram', 'matte', 'solid', 'metal', 'glass', 'crystal', 'wood', 'stone'];
    for (const m of materials) {
      if (text.includes(m)) {
        const mapped =
          m === 'glow' || m === 'hologram' ? 'neon' :
          m === 'solid' ? 'matte' :
          m === 'crystal' ? 'glass' : m;
        return this.onCommand({ type: 'material', value: mapped, label: `Material: ${mapped}` });
      }
    }

    // Colors
    for (const [name, hex] of Object.entries(colorMap)) {
      if (text.includes(name)) {
        return this.onCommand({ type: 'color', value: hex, label: `Color: ${name}` });
      }
    }
  }
}
