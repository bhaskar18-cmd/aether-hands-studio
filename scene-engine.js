/**
 * scene-engine.js (v2 — AR Transparency, Symmetry, Grab/Move, Templates, Lighting, Snapshot)
 * Three.js 3D creation engine supporting:
 * - Freehand 3D air ribbon drawing with live Mirror Symmetry (X, Z, Radial 4x)
 * - Snap-to-grid voxel blocks
 * - 11 primitive & architectural 3D shapes
 * - Move / Grab mode with glowing selection highlight
 * - Procedural materials (Neon, Matte, Metal, Glass, Wood, Stone)
 * - Transparent AR background mode for fullscreen live webcam overlay
 * - 4 lighting presets, Auto-Spin turntable, 4 starter templates
 * - Undo/Redo stack, local save/load, .GLB/.OBJ export, and PNG Snapshot
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { OBJExporter } from 'three/addons/exporters/OBJExporter.js';

const STORAGE_KEY = 'aether_hands_studio_scene_v2';

function createProceduralTexture(kind) {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');

  if (kind === 'wood') {
    ctx.fillStyle = '#9b6b43';
    ctx.fillRect(0, 0, 128, 128);
    for (let y = 0; y < 128; y += 2) {
      const shade = 120 + Math.sin(y * 0.23) * 20 + Math.random() * 14;
      ctx.fillStyle = `rgba(${shade}, ${shade * 0.65}, ${shade * 0.38}, 0.45)`;
      ctx.fillRect(0, y, 128, 2);
    }
  } else {
    ctx.fillStyle = '#738294';
    ctx.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 650; i++) {
      const v = 90 + Math.floor(Math.random() * 75);
      ctx.fillStyle = `rgba(${v},${v + 5},${v + 12},0.35)`;
      ctx.fillRect(Math.random() * 128, Math.random() * 128, 3, 3);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

export class SceneEngine {
  constructor(canvas, onCountChange) {
    this.canvas = canvas;
    this.onCountChange = onCountChange || (() => {});

    this.mode = 'draw'; // draw | blocks | shapes | move | erase
    this.shape = 'box';
    this.materialType = 'neon';
    this.color = '#00f0ff';
    this.size = 1.0;
    this.snapToGrid = true;
    this.depthZ = 0;
    this.symmetry = 'none'; // none | x | z | radial4
    this.autoSpin = false;
    this.arMode = false;

    this.woodTex = createProceduralTexture('wood');
    this.stoneTex = createProceduralTexture('stone');

    this.creations = new THREE.Group();
    this.creations.name = 'AetherCreations';

    this.undoStack = [];
    this.redoStack = [];
    this.activeStrokeGroups = [];
    this.lastDrawPoint = null;
    this.lastPlaceKey = '';
    this.lastEraseTime = 0;
    this.grabbedObject = null;
    this.grabOffset = new THREE.Vector3();
    this.selectionBox = null;

    this.initScene();
    this.initLights();
    this.initEnvironment();
    this.initCursors();
    this.initGhost();

    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();

    this.animate = this.animate.bind(this);
    this.handleResize = this.handleResize.bind(this);
    window.addEventListener('resize', this.handleResize);
    this.handleResize();
    this.animate();
  }

  initScene() {
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.setClearColor('#040914', 1);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#040914');
    this.scene.fog = new THREE.FogExp2('#040914', 0.024);

    this.camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.1, 140);
    this.camera.position.set(0, 6.2, 13.5);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.target.set(0, 2.0, 0);
    this.controls.maxDistance = 42;
    this.controls.minDistance = 2.5;

    this.scene.add(this.creations);
  }

  initLights() {
    this.ambientLight = new THREE.AmbientLight('#8fb8d8', 0.7);
    this.scene.add(this.ambientLight);

    this.keyLight = new THREE.DirectionalLight('#ffffff', 1.25);
    this.keyLight.position.set(8, 16, 10);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.scene.add(this.keyLight);

    this.rimLight1 = new THREE.PointLight('#00f0ff', 1.7, 36);
    this.rimLight1.position.set(-10, 6, -8);
    this.scene.add(this.rimLight1);

    this.rimLight2 = new THREE.PointLight('#ffaa2b', 1.1, 32);
    this.rimLight2.position.set(10, 4, -6);
    this.scene.add(this.rimLight2);
  }

  initEnvironment() {
    this.gridHelper = new THREE.GridHelper(32, 32, '#00f0ff', '#0f2842');
    this.gridHelper.position.y = 0;
    this.scene.add(this.gridHelper);

    const ringGeo = new THREE.RingGeometry(5.6, 5.75, 64);
    const ringMat = new THREE.MeshBasicMaterial({
      color: '#00f0ff',
      transparent: true,
      opacity: 0.3,
      side: THREE.DoubleSide
    });
    this.floorRing = new THREE.Mesh(ringGeo, ringMat);
    this.floorRing.rotation.x = -Math.PI / 2;
    this.floorRing.position.y = 0.02;
    this.scene.add(this.floorRing);

    const count = 260;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 44;
      positions[i * 3 + 1] = Math.random() * 20;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 44;
    }
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const pMat = new THREE.PointsMaterial({
      color: '#63f3ff',
      size: 0.09,
      transparent: true,
      opacity: 0.48
    });
    this.particles = new THREE.Points(pGeo, pMat);
    this.scene.add(this.particles);
  }

  initCursors() {
    this.handCursors = [this.createCursorMesh('#00f0ff'), this.createCursorMesh('#ffaa2b')];
    this.handCursors.forEach((c) => {
      c.visible = false;
      this.scene.add(c);
    });
  }

  createCursorMesh(color) {
    const group = new THREE.Group();
    const core = new THREE.Mesh(
      new THREE.SphereGeometry(0.16, 16, 16),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.92 })
    );
    const halo = new THREE.Mesh(
      new THREE.RingGeometry(0.24, 0.32, 24),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.72, side: THREE.DoubleSide })
    );
    group.add(core);
    group.add(halo);
    group.userData = { core, halo };
    return group;
  }

  initGhost() {
    this.ghostMesh = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshBasicMaterial({
        color: this.color,
        wireframe: true,
        transparent: true,
        opacity: 0.62
      })
    );
    this.ghostMesh.visible = false;
    this.scene.add(this.ghostMesh);

    this.selectionBox = new THREE.BoxHelper(new THREE.Object3D(), '#00ffaa');
    this.selectionBox.visible = false;
    this.scene.add(this.selectionBox);
  }

  setARBackground(enabled) {
    this.arMode = enabled;
    if (enabled) {
      this.scene.background = null;
      this.scene.fog = null;
      this.renderer.setClearColor(0x000000, 0);
      this.gridHelper.visible = true;
      this.gridHelper.material.transparent = true;
      this.gridHelper.material.opacity = 0.35;
      this.particles.visible = false;
    } else {
      this.applyLighting(this.currentLighting || 'arc');
      this.gridHelper.material.opacity = 1;
      this.particles.visible = true;
    }
  }

  applyLighting(preset) {
    this.currentLighting = preset;
    const themes = {
      arc: { bg: '#040914', amb: '#8fb8d8', ambI: 0.7, key: '#ffffff', r1: '#00f0ff', r2: '#ffaa2b', grid: '#00f0ff' },
      sunset: { bg: '#160a14', amb: '#ffbd99', ambI: 0.75, key: '#ffd9b3', r1: '#ff5e62', r2: '#ffaa2b', grid: '#ff7a59' },
      studio: { bg: '#182230', amb: '#e2ecf5', ambI: 1.05, key: '#ffffff', r1: '#60a5fa', r2: '#e2e8f0', grid: '#60a5fa' },
      space: { bg: '#020308', amb: '#4c5e8a', ambI: 0.45, key: '#dbeafe', r1: '#8b5cf6', r2: '#00f0ff', grid: '#6d28d9' }
    };
    const t = themes[preset] || themes.arc;
    if (!this.arMode) {
      this.scene.background = new THREE.Color(t.bg);
      this.scene.fog = new THREE.FogExp2(t.bg, 0.022);
      this.renderer.setClearColor(t.bg, 1);
    }
    this.ambientLight.color.set(t.amb);
    this.ambientLight.intensity = t.ambI;
    this.keyLight.color.set(t.key);
    this.rimLight1.color.set(t.r1);
    this.rimLight2.color.set(t.r2);
    this.floorRing.material.color.set(t.grid);
  }

  updateGhostGeometry() {
    this.ghostMesh.geometry.dispose();
    if (this.mode === 'blocks') {
      this.ghostMesh.geometry = new THREE.BoxGeometry(this.size, this.size, this.size);
    } else if (this.mode === 'shapes') {
      this.ghostMesh.geometry = this.buildShapeGeometry(this.shape, this.size);
    } else if (this.mode === 'move') {
      this.ghostMesh.geometry = new THREE.OctahedronGeometry(0.28, 0);
    } else {
      this.ghostMesh.geometry = new THREE.SphereGeometry(0.16 * this.size, 12, 12);
    }
    const col = this.mode === 'erase' ? '#ff4769' : this.mode === 'move' ? '#00e599' : this.color;
    this.ghostMesh.material.color.set(col);
  }

  buildShapeGeometry(shape, s) {
    switch (shape) {
      case 'sphere': return new THREE.SphereGeometry(0.55 * s, 24, 18);
      case 'cylinder': return new THREE.CylinderGeometry(0.42 * s, 0.42 * s, 1.1 * s, 22);
      case 'cone': return new THREE.ConeGeometry(0.52 * s, 1.2 * s, 20);
      case 'torus': return new THREE.TorusGeometry(0.48 * s, 0.16 * s, 14, 30);
      case 'pyramid': return new THREE.ConeGeometry(0.62 * s, 1.1 * s, 4);
      case 'arch': return new THREE.TorusGeometry(0.65 * s, 0.18 * s, 12, 24, Math.PI);
      case 'crystal': return new THREE.DodecahedronGeometry(0.58 * s, 0);
      case 'knot': return new THREE.TorusKnotGeometry(0.42 * s, 0.12 * s, 56, 10);
      case 'wedge': {
        const extrudeShape = new THREE.Shape();
        extrudeShape.moveTo(-0.5 * s, -0.5 * s);
        extrudeShape.lineTo(0.5 * s, -0.5 * s);
        extrudeShape.lineTo(-0.5 * s, 0.5 * s);
        extrudeShape.closePath();
        const geo = new THREE.ExtrudeGeometry(extrudeShape, { depth: s, bevelEnabled: false });
        geo.center();
        return geo;
      }
      case 'stairs': {
        const st = new THREE.Shape();
        const step = s / 3;
        st.moveTo(-0.5 * s, -0.5 * s);
        st.lineTo(0.5 * s, -0.5 * s);
        st.lineTo(0.5 * s, -0.5 * s + step);
        st.lineTo(0.5 * s - step, -0.5 * s + step);
        st.lineTo(0.5 * s - step, -0.5 * s + step * 2);
        st.lineTo(0.5 * s - step * 2, -0.5 * s + step * 2);
        st.lineTo(0.5 * s - step * 2, 0.5 * s);
        st.lineTo(-0.5 * s, 0.5 * s);
        st.closePath();
        const geo = new THREE.ExtrudeGeometry(st, { depth: s, bevelEnabled: false });
        geo.center();
        return geo;
      }
      case 'box':
      default:
        return new THREE.BoxGeometry(s, s, s);
    }
  }

  buildMaterial(matType = this.materialType, hex = this.color) {
    const col = new THREE.Color(hex);
    switch (matType) {
      case 'neon':
        return new THREE.MeshStandardMaterial({
          color: col, emissive: col, emissiveIntensity: 0.92, roughness: 0.22, metalness: 0.15
        });
      case 'metal':
        return new THREE.MeshStandardMaterial({ color: col, metalness: 0.88, roughness: 0.18 });
      case 'glass':
        return new THREE.MeshPhysicalMaterial({
          color: col, roughness: 0.06, metalness: 0.05, transparent: true, opacity: 0.48
        });
      case 'wood':
        return new THREE.MeshStandardMaterial({
          color: col.clone().lerp(new THREE.Color('#c89c72'), 0.45),
          map: this.woodTex, roughness: 0.84, metalness: 0.02
        });
      case 'stone':
        return new THREE.MeshStandardMaterial({
          color: col.clone().lerp(new THREE.Color('#9aa6b2'), 0.5),
          map: this.stoneTex, roughness: 0.92, metalness: 0.05
        });
      case 'matte':
      default:
        return new THREE.MeshStandardMaterial({ color: col, roughness: 0.78, metalness: 0.04 });
    }
  }

  getSymmetryPoints(pos) {
    if (this.symmetry === 'x') {
      return [pos.clone(), new THREE.Vector3(-pos.x, pos.y, pos.z)];
    }
    if (this.symmetry === 'z') {
      return [pos.clone(), new THREE.Vector3(pos.x, pos.y, -pos.z)];
    }
    if (this.symmetry === 'radial4') {
      return [
        pos.clone(),
        new THREE.Vector3(-pos.x, pos.y, pos.z),
        new THREE.Vector3(pos.x, pos.y, -pos.z),
        new THREE.Vector3(-pos.x, pos.y, -pos.z)
      ];
    }
    return [pos.clone()];
  }

  snapPoint(pos) {
    if (!this.snapToGrid) return pos.clone();
    const step = this.mode === 'blocks' ? this.size : 0.5;
    return new THREE.Vector3(
      Math.round(pos.x / step) * step,
      Math.max(step * 0.5, Math.round(pos.y / step) * step),
      Math.round(pos.z / step) * step
    );
  }

  mapHandToWorld(handPos) {
    const x = (handPos.x - 0.5) * 15;
    const y = Math.max(0.35, (1 - handPos.y) * 8.6 + 0.35);
    const z = Math.max(-7.5, Math.min(7.5, this.depthZ + handPos.z * 5.2));
    return new THREE.Vector3(x, y, z);
  }

  setCursor(index, worldPos, gesture) {
    const cursor = this.handCursors[index];
    if (!cursor) return;
    if (!worldPos) {
      cursor.visible = false;
      return;
    }
    cursor.visible = true;
    cursor.position.copy(worldPos);
    cursor.userData.halo.lookAt(this.camera.position);

    let c = '#00f0ff';
    if (gesture === 'PINCH') c = '#ffaa2b';
    else if (gesture === 'FIST') c = '#ff4769';
    else if (gesture === 'OPEN_PALM') c = '#00e599';
    else if (gesture === 'PEACE') c = '#a855f7';
    cursor.userData.core.material.color.set(c);
    cursor.userData.halo.material.color.set(c);
    const scale = gesture === 'PINCH' ? 0.78 : 1.0;
    cursor.scale.setScalar(scale);
  }

  hideAllCursors() {
    this.handCursors.forEach((c) => { c.visible = false; });
    this.ghostMesh.visible = false;
  }

  showGhost(worldPos) {
    const p = this.mode === 'draw' || this.mode === 'move' ? worldPos : this.snapPoint(worldPos);
    this.ghostMesh.position.copy(p);
    this.ghostMesh.visible = true;
  }

  // ---- DRAW WITH SYMMETRY ----

  startStroke() {
    this.lastDrawPoint = null;
    this.activeStrokeGroups = [];
    const count = this.symmetry === 'radial4' ? 4 : (this.symmetry === 'none' ? 1 : 2);
    const batch = [];

    for (let i = 0; i < count; i++) {
      const grp = new THREE.Group();
      grp.userData = {
        kind: 'stroke',
        color: this.color,
        materialType: this.materialType,
        size: this.size,
        points: []
      };
      this.creations.add(grp);
      this.activeStrokeGroups.push(grp);
      batch.push(grp);
    }
    this.pushUndo({ type: 'addBatch', objects: batch });
    this.updateCount();
  }

  addStrokePoint(worldPos) {
    if (this.activeStrokeGroups.length === 0) this.startStroke();
    if (this.lastDrawPoint && worldPos.distanceTo(this.lastDrawPoint) < 0.14) return;

    const r = Math.max(0.06, 0.12 * this.size);
    const mat = this.buildMaterial();
    const symPoints = this.getSymmetryPoints(worldPos);
    const prevSym = this.lastDrawPoint ? this.getSymmetryPoints(this.lastDrawPoint) : null;

    symPoints.forEach((pt, idx) => {
      const grp = this.activeStrokeGroups[idx];
      if (!grp) return;
      if (prevSym && prevSym[idx]) {
        const curve = new THREE.LineCurve3(prevSym[idx], pt);
        grp.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 1, r, 8, false), mat));
      }
      const joint = new THREE.Mesh(new THREE.SphereGeometry(r, 10, 10), mat);
      joint.position.copy(pt);
      grp.add(joint);
      grp.userData.points.push([pt.x, pt.y, pt.z]);
    });

    this.lastDrawPoint = worldPos.clone();
  }

  endStroke() {
    this.activeStrokeGroups = [];
    this.lastDrawPoint = null;
  }

  // ---- PLACE BLOCK OR SHAPE WITH SYMMETRY ----

  placeBlockOrShape(worldPos, isBlock) {
    const pos = this.snapPoint(worldPos);
    const key = `${pos.x.toFixed(1)},${pos.y.toFixed(1)},${pos.z.toFixed(1)},${isBlock ? 'box' : this.shape},${this.symmetry}`;
    if (key === this.lastPlaceKey) return false;
    this.lastPlaceKey = key;

    const shapeName = isBlock ? 'box' : this.shape;
    const pts = this.getSymmetryPoints(pos);
    const batch = [];

    for (const p of pts) {
      const geo = this.buildShapeGeometry(shapeName, this.size);
      const mat = this.buildMaterial();
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(p);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData = {
        kind: 'mesh',
        shape: shapeName,
        size: this.size,
        color: this.color,
        materialType: this.materialType
      };
      this.creations.add(mesh);
      batch.push(mesh);
    }

    this.pushUndo({ type: 'addBatch', objects: batch });
    this.updateCount();
    return true;
  }

  resetPlaceDebounce() {
    this.lastPlaceKey = '';
  }

  // ---- MOVE / GRAB MODE ----

  findClosestObject(worldPos, radius = 1.6) {
    let closest = null;
    let bestDist = radius;
    for (const child of this.creations.children) {
      const box = new THREE.Box3().setFromObject(child);
      if (box.containsPoint(worldPos)) return child;
      const center = box.getCenter(new THREE.Vector3());
      const d = center.distanceTo(worldPos);
      if (d < bestDist) {
        bestDist = d;
        closest = child;
      }
    }
    return closest;
  }

  grabNear(worldPos) {
    if (!this.grabbedObject) {
      const target = this.findClosestObject(worldPos, 1.8 * this.size);
      if (!target) {
        this.selectionBox.visible = false;
        return false;
      }
      this.grabbedObject = target;
      this.grabOffset.copy(target.position).sub(worldPos);
    }
    this.grabbedObject.position.copy(worldPos).add(this.grabOffset);
    this.selectionBox.setFromObject(this.grabbedObject);
    this.selectionBox.visible = true;
    return true;
  }

  releaseGrab() {
    this.grabbedObject = null;
    this.selectionBox.visible = false;
  }

  eraseNear(worldPos, radius = 1.1) {
    const now = performance.now();
    if (now - this.lastEraseTime < 220) return false;
    const closest = this.findClosestObject(worldPos, radius);
    if (closest) {
      this.creations.remove(closest);
      this.pushUndo({ type: 'removeBatch', objects: [closest] });
      this.updateCount();
      this.lastEraseTime = now;
      return true;
    }
    return false;
  }

  orbitByDelta(dx, dy) {
    const offset = this.camera.position.clone().sub(this.controls.target);
    const spherical = new THREE.Spherical().setFromVector3(offset);
    spherical.theta -= dx * 2.6;
    spherical.phi = Math.max(0.2, Math.min(Math.PI * 0.48, spherical.phi + dy * 1.9));
    offset.setFromSpherical(spherical);
    this.camera.position.copy(this.controls.target).add(offset);
    this.controls.update();
  }

  zoomByFactor(factor) {
    const offset = this.camera.position.clone().sub(this.controls.target);
    const nextLen = Math.max(2.8, Math.min(38, offset.length() * factor));
    offset.setLength(nextLen);
    this.camera.position.copy(this.controls.target).add(offset);
    this.controls.update();
  }

  resetCamera() {
    this.camera.position.set(0, 6.2, 13.5);
    this.controls.target.set(0, 2.0, 0);
    this.controls.update();
  }

  // ---- HISTORY ----

  pushUndo(entry) {
    this.undoStack.push(entry);
    if (this.undoStack.length > 90) this.undoStack.shift();
    this.redoStack = [];
  }

  undo() {
    const entry = this.undoStack.pop();
    if (!entry) return false;
    if (entry.type === 'addBatch') {
      entry.objects.forEach((o) => this.creations.remove(o));
    } else if (entry.type === 'removeBatch') {
      entry.objects.forEach((o) => this.creations.add(o));
    }
    this.redoStack.push(entry);
    this.updateCount();
    return true;
  }

  redo() {
    const entry = this.redoStack.pop();
    if (!entry) return false;
    if (entry.type === 'addBatch') {
      entry.objects.forEach((o) => this.creations.add(o));
    } else if (entry.type === 'removeBatch') {
      entry.objects.forEach((o) => this.creations.remove(o));
    }
    this.undoStack.push(entry);
    this.updateCount();
    return true;
  }

  clearScene() {
    while (this.creations.children.length > 0) {
      this.creations.remove(this.creations.children[0]);
    }
    this.undoStack = [];
    this.redoStack = [];
    this.selectionBox.visible = false;
    this.updateCount();
  }

  // ---- TEMPLATES ----

  loadTemplate(name = 'citadel') {
    this.clearScene();
    const add = (shape, pos, size, matType, color, rot = [0, 0, 0]) => {
      const mesh = new THREE.Mesh(this.buildShapeGeometry(shape, size), this.buildMaterial(matType, color));
      mesh.position.set(...pos);
      mesh.rotation.set(...rot);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData = { kind: 'mesh', shape, size, color, materialType: matType };
      this.creations.add(mesh);
    };

    if (name === 'city') {
      add('box', [0, 0.25, 0], 6.5, 'stone', '#475569');
      // Towers
      add('box', [-2.0, 2.2, -1.5], 1.4, 'glass', '#3b82f6');
      add('box', [-2.0, 3.6, -1.5], 1.2, 'metal', '#94a3b8');
      add('cone', [-2.0, 4.7, -1.5], 1.1, 'neon', '#00f0ff');
      add('box', [1.8, 2.8, -1.0], 1.6, 'metal', '#64748b');
      add('box', [1.8, 4.2, -1.0], 1.2, 'glass', '#00f0ff');
      add('pyramid', [1.8, 5.4, -1.0], 1.0, 'neon', '#ffaa2b');
      add('cylinder', [0, 2.0, 1.4], 1.3, 'glass', '#8b5cf6');
      add('torus', [0, 2.7, 1.4], 1.3, 'neon', '#00e599', [Math.PI / 2, 0, 0]);
      add('stairs', [0, 0.8, 2.6], 1.2, 'stone', '#94a3b8');
    } else if (name === 'satellite') {
      add('sphere', [0, 3.2, 0], 1.3, 'metal', '#e2e8f0');
      add('torus', [0, 3.2, 0], 2.1, 'metal', '#64748b', [Math.PI / 2, 0, 0]);
      add('cylinder', [0, 3.2, 0], 0.5, 'neon', '#00f0ff', [0, 0, Math.PI / 2]);
      add('box', [-3.0, 3.2, 0], 1.5, 'glass', '#3b82f6');
      add('box', [3.0, 3.2, 0], 1.5, 'glass', '#3b82f6');
      add('cone', [0, 4.4, 0], 0.8, 'neon', '#ffaa2b');
      add('knot', [0, 1.6, 0], 0.9, 'neon', '#00f0ff');
    } else if (name === 'garden') {
      add('cylinder', [0, 0.35, 0], 4.8, 'wood', '#8b5a2b');
      const coords = [[-1.6, 1.3, -1], [1.6, 1.5, -1.1], [0, 2.1, 0], [-1.2, 1.0, 1.4], [1.3, 1.2, 1.2]];
      const cols = ['#00e599', '#8b5cf6', '#00f0ff', '#ff5fb2', '#ffaa2b'];
      coords.forEach((p, i) => {
        add('crystal', p, i === 2 ? 1.5 : 0.95, i % 2 === 0 ? 'glass' : 'neon', cols[i]);
      });
      add('torus', [0, 2.1, 0], 2.2, 'neon', '#00f0ff', [Math.PI / 2.2, 0, 0]);
    } else {
      // Holographic Citadel (default)
      add('cylinder', [0, 0.4, 0], 4.2, 'stone', '#64748b');
      add('box', [0, 1.0, 0], 1.2, 'metal', '#334155');
      [[-2, 1.6, -2], [2, 1.6, -2], [-2, 1.6, 2], [2, 1.6, 2]].forEach((p) => {
        add('cylinder', p, 0.9, 'metal', '#94a3b8');
        add('cone', [p[0], p[1] + 1.0, p[2]], 0.7, 'neon', '#00f0ff');
      });
      add('arch', [0, 1.9, 0], 2.2, 'glass', '#00f0ff', [0, 0, 0]);
      add('arch', [0, 1.9, 0], 2.2, 'glass', '#00f0ff', [0, Math.PI / 2, 0]);
      add('sphere', [0, 2.7, 0], 1.0, 'neon', '#ffaa2b');
      add('torus', [0, 2.7, 0], 1.9, 'neon', '#00f0ff', [Math.PI / 3, 0, 0]);
      add('torus', [0, 2.7, 0], 2.3, 'neon', '#8b5cf6', [-Math.PI / 4, Math.PI / 6, 0]);
      add('pyramid', [0, 4.3, 0], 1.1, 'metal', '#fde047');
    }

    this.updateCount();
  }

  // ---- LOCAL SAVE / LOAD ----

  saveLocal() {
    const items = this.creations.children.map((obj) => {
      if (obj.userData.kind === 'stroke') {
        return {
          kind: 'stroke',
          color: obj.userData.color,
          materialType: obj.userData.materialType,
          size: obj.userData.size,
          points: obj.userData.points
        };
      }
      return {
        kind: 'mesh',
        shape: obj.userData.shape || 'box',
        size: obj.userData.size || 1,
        color: obj.userData.color || '#00f0ff',
        materialType: obj.userData.materialType || 'matte',
        pos: [obj.position.x, obj.position.y, obj.position.z],
        rot: [obj.rotation.x, obj.rotation.y, obj.rotation.z]
      };
    });
    localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    return items.length;
  }

  loadLocal() {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return 0;
    const items = JSON.parse(raw);
    this.clearScene();

    for (const item of items) {
      if (item.kind === 'mesh') {
        const mesh = new THREE.Mesh(
          this.buildShapeGeometry(item.shape, item.size),
          this.buildMaterial(item.materialType, item.color)
        );
        mesh.position.set(...item.pos);
        if (item.rot) mesh.rotation.set(...item.rot);
        mesh.userData = {
          kind: 'mesh', shape: item.shape, size: item.size, color: item.color, materialType: item.materialType
        };
        this.creations.add(mesh);
      } else if (item.kind === 'stroke' && Array.isArray(item.points) && item.points.length > 0) {
        const grp = new THREE.Group();
        grp.userData = { ...item };
        const mat = this.buildMaterial(item.materialType, item.color);
        const r = Math.max(0.06, 0.12 * item.size);
        let prev = null;
        for (const pArr of item.points) {
          const p = new THREE.Vector3(...pArr);
          if (prev) {
            grp.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.LineCurve3(prev, p), 1, r, 8, false), mat));
          }
          const joint = new THREE.Mesh(new THREE.SphereGeometry(r, 10, 10), mat);
          joint.position.copy(p);
          grp.add(joint);
          prev = p;
        }
        this.creations.add(grp);
      }
    }
    this.updateCount();
    return items.length;
  }

  // ---- EXPORT .GLB, .OBJ, AND SNAPSHOT .PNG ----

  exportGLB() {
    return new Promise((resolve, reject) => {
      const exporter = new GLTFExporter();
      exporter.parse(
        this.creations,
        (result) => {
          this.triggerDownload(new Blob([result], { type: 'model/gltf-binary' }), `aether-creation-${Date.now()}.glb`);
          resolve();
        },
        (err) => reject(err),
        { binary: true }
      );
    });
  }

  exportOBJ() {
    const exporter = new OBJExporter();
    const objText = exporter.parse(this.creations);
    this.triggerDownload(new Blob([objText], { type: 'text/plain' }), `aether-creation-${Date.now()}.obj`);
  }

  captureSnapshot(arCanvas) {
    const out = document.createElement('canvas');
    out.width = this.canvas.width;
    out.height = this.canvas.height;
    const ctx = out.getContext('2d');
    if (this.arMode && arCanvas && arCanvas.width > 0) {
      ctx.drawImage(arCanvas, 0, 0, out.width, out.height);
    } else {
      ctx.fillStyle = '#040914';
      ctx.fillRect(0, 0, out.width, out.height);
    }
    this.renderer.render(this.scene, this.camera);
    ctx.drawImage(this.canvas, 0, 0, out.width, out.height);
    out.toBlob((blob) => {
      if (blob) this.triggerDownload(blob, `aether-snapshot-${Date.now()}.png`);
    }, 'image/png');
  }

  triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  getPointerWorldPos(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);

    const planeNormal = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
    const planePoint = new THREE.Vector3(0, 2, this.depthZ);
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(planeNormal, planePoint);
    const hit = new THREE.Vector3();
    if (this.raycaster.ray.intersectPlane(plane, hit)) {
      hit.y = Math.max(0.25, hit.y);
      return hit;
    }
    return new THREE.Vector3(0, 2, this.depthZ);
  }

  updateCount() {
    this.onCountChange(this.creations.children.length);
  }

  handleResize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  animate() {
    requestAnimationFrame(this.animate);
    if (this.autoSpin) {
      this.creations.rotation.y += 0.0055;
    }
    this.controls.update();
    if (this.particles && this.particles.visible) {
      this.particles.rotation.y += 0.0005;
    }
    this.renderer.render(this.scene, this.camera);
  }
}
