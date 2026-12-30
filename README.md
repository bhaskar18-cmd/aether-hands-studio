# Aether Hands Studio

Create **3D shapes, voxel buildings, and glowing air art** using just your hands via webcam — right inside your browser, with no VR headset or installation required.

**[Launch Live App](https://bhaskar18-cmd.github.io/aether-hands-studio/)**

---

## Safety & Privacy First (No Fingerprints Read)

Before the creation controls open, the app runs a quick **hand joint calibration scan** inside your browser:
- **Zero fingerprints read:** Only **21 basic 3D joint coordinates** (knuckles & fingertips) and palm span are calculated in memory to tune depth and pinch sensitivity.
- **Zero photos stored:** Camera frames are never saved or converted to images.
- **Zero network uploads:** All tracking runs 100% locally on your device using WebGL / MediaPipe.
- Prefer not to use a camera? Click **Continue with Mouse / Demo Mode** anytime.

---

## Features

- **Privacy-Safe Hand Calibration Gate:** Holographic scanner ring calibrates your palm span before unlocking studio controls, with a one-click **Re-scan** button.
- **All 3 Creation Modes:**
  - **Draw:** Pinch to paint smooth glowing 3D ribbons in mid-air.
  - **Blocks:** Snap-to-grid voxel builder for castles, buildings, and crafts.
  - **Shapes:** Place `Cube`, `Sphere`, `Cylinder`, `Cone`, `Torus`, `Pyramid`, and `Arch`.
  - **Erase:** Point/fist or click to remove pieces.
- **Materials & Colors:** `Neon`, `Matte`, `Metal`, `Glass`, `Wood`, `Stone` (procedural textures) + curated palette & custom color picker.
- **Optional Voice Commands:** Toggle **Voice** in the top bar (Web Speech API) to say *"draw"*, *"blocks"*, *"sphere"*, *"gold"*, *"metal"*, *"undo"*, *"clear"*, *"demo"*, *"export"*, etc.
- **Save / Load & 3D Export:**
  - Local browser save/load (`localStorage`)
  - Export creations as **`.GLB`** (Blender / AR) or **`.OBJ`** (3D printing)
- **Undo / Redo + Starter Build:** Includes a one-click holographic citadel showcase.

---

## Hand Gesture Controls

| Gesture | Action |
| :--- | :--- |
| **Pinch** (Thumb + Index) | Draw, place block, spawn shape, or erase |
| **Open Palm** | Orbit camera around your creation |
| **Two Hands Pinch & Spread** | Zoom in / out |
| **Closed Fist** | Erase object under cursor |
| **Mouse Fallback** | Left-click/drag creates • Right-drag orbits • Scroll zooms |

---

## Tech Stack

- **3D Rendering:** [Three.js](https://threejs.org/) (`r160`, WebGL + `OrbitControls` + `GLTFExporter` + `OBJExporter`)
- **Hand Tracking:** [MediaPipe Hands](https://developers.google.com/mediapipe) (client-side 21-landmark skeleton tracking)
- **Voice Control:** Native Web Speech API
- **Hosting:** Static zero-build ES modules hosted on GitHub Pages

---

## Local Development

No build step required! Just serve the folder over HTTP/HTTPS:

```bash
python3 -m http.server 8080
```

Then open `http://localhost:8080` in Chrome, Edge, or Safari.
