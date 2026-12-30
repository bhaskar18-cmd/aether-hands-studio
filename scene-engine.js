/**
 * scene-engine.js
 * Three.js 3D creation engine supporting:
 * - Freehand 3D air ribbon drawing (TubeGeometry)
 * - Snap-to-grid voxel blocks
 * - Primitive 3D shapes (box, sphere, cylinder, cone, torus, pyramid, arch)
 * - Procedural materials (Neon, Matte, Metal, Glass, Wood, Stone)
 * - Dual holographic 3D hand cursors + ghost placement preview
 * - Undo/Redo stack, local save/load, starter citadel build, .GLB & .OBJ export
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { OBJExporter } from 'three/addons/exporters/OBJExporter.js';

const STORAGE_KEY = 'aether_hands_studio_scene_v1';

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

    this.mode = 'draw'; // draw | blocks | shapes | erase
    this.shape = 'box';
    this.materialType = 'neon';
    this.color = '#00f0ff';
    this.size = 1.0;
    this.snapToGrid = true;
    this.depthZ = 0;

    this.woodTex = createProceduralTexture('wood');
    this.stoneTex = createProceduralTexture('stone');

    this.creations = new THREE.Group();
    this.creations.name = 'AetherCreations';

    this.undoStack = [];
    this.redoStack = [];
    this.lastDrawPoint = null;
    this.activeStrokeGroup = null;
    this.lastPlaceKey = '';
    this.lastEraseTime = 0;

    this.initScene();
    this.initLights();
    this.initEnvironment();
    this.initCursors();
    this.initGhost();

    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.isPointerDown = false;
    this.pointerActive = false;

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
      alpha: false
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;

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
    this.controls.mouseButtons = {
      LEFT: THREE.MOUSE.ROTATE,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: THREE.MOUSE.ROTATE
    };

    this.scene.add(this.creations);
  }

  initLights() {
    const ambient = new THREE.AmbientLight('#8fb8d8', 0.65);
    this.scene.add(ambient);

    const key = new THREE.DirectionalLight('#ffffff', 1.25);
    key.position.set(8, 16, 10);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    this.scene.add(key);

    const rimCyan = new THREE.PointLight('#00f0ff', 1.6, 36);
    rimCyan.position.set(-10, 6, -8);
    this.scene.add(rimCyan);

    const rimAmber = new THREE.PointLight('#ffaa2b', 1.0, 32);
    rimAmber.position.set(10, 4, -6);
    this.scene.add(rimAmber);
  }

  initEnvironment() {
    // Holographic floor grid
    const grid = new THREE.GridHelper(32, 32, '#00f0ff', '#0f2842');
    grid.position.y = 0;
    this.scene.add(grid);

    // Subtle glowing platform ring
    const ringGeo = new THREE.RingGeometry(5.6, 5.75, 64);
    const ringMat = new THREE.MeshBasicMaterial({
      color: '#00f0ff',
      transparent: true,
      opacity: 0.28,
      side: THREE.DoubleSide
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.02;
    this.scene.add(ring);

    // Ambient floating dust particles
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
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9 })
    );
    const halo = new THREE.Mesh(
      new THREE.RingGeometry(0.24, 0.31, 24),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.65, side: THREE.DoubleSide })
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
        opacity: 0.55
      })
    );
    this.ghostMesh.visible = false;
    this.scene.add(this.ghostMesh);
  }

  updateGhostGeometry() {
    this.ghostMesh.geometry.dispose();
    if (this.mode === 'blocks') {
      this.ghostMesh.geometry = new THREE.BoxGeometry(this.size, this.size, this.size);
    } else if (this.mode === 'shapes') {
      this.ghostMesh.geometry = this.buildShapeGeometry(this.shape, this.size);
    } else {
      this.ghostMesh.geometry = new THREE.SphereGeometry(0.16 * this.size, 12, 12);
    }
    this.ghostMesh.material.color.set(this.mode === 'erase' ? '#ff4769' : this.color);
  }

  buildShapeGeometry(shape, s) {
    switch (shape) {
      case 'sphere': return new THREE.SphereGeometry(0.55 * s, 24, 18);
      case 'cylinder': return new THREE.CylinderGeometry(0.42 * s, 0.42 * s, 1.1 * s, 22);
      case 'cone': return new THREE.ConeGeometry(0.52 * s, 1.2 * s, 20);
      case 'torus': return new THREE.TorusGeometry(0.48 * s, 0.16 * s, 14, 30);
      case 'pyramid': return new THREE.ConeGeometry(0.62 * s, 1.1 * s, 4);
      case 'arch': return new THREE.TorusGeometry(0.65 * s, 0.18 * s, 12, 24, Math.PI);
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
          color: col,
          emissive: col,
          emissiveIntensity: 0.9,
          roughness: 0.25,
          metalness: 0.15
        });
      case 'metal':
        return new THREE.MeshStandardMaterial({
          color: col,
          metalness: 0.88,
          roughness: 0.2
        });
      case 'glass':
        return new THREE.MeshPhysicalMaterial({
          color: col,
          roughness: 0.08,
          metalness: 0.05,
          transparent: true,
          opacity: 0.48
        });
      case 'wood':
        return new THREE.MeshStandardMaterial({
          color: col.clone().lerp(new THREE.Color('#c89c72'), 0.45),
          map: this.woodTex,
          roughness: 0.85,
          metalness: 0.02
        });
      case 'stone':
        return new THREE.MeshStandardMaterial({
          color: col.clone().lerp(new THREE.Color('#9aa6b2'), 0.5),
          map: this.stoneTex,
          roughness: 0.92,
          metalness: 0.05
        });
      case 'matte':
      default:
        return new THREE.MeshStandardMaterial({
          color: col,
          roughness: 0.78,
          metalness: 0.04
        });
    }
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
    // Normalized (0..1) -> comfortable 3D air volume centered above floor grid
    const x = (handPos.x - 0.5) * 14;
    const y = Math.max(0.4, (1 - handPos.y) * 8.2 + 0.4);
    const z = Math.max(-7, Math.min(7, this.depthZ + handPos.z * 5.2));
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
    cursor.userData.core.material.color.set(c);
    cursor.userData.halo.material.color.set(c);
  }

  hideAllCursors() {
    this.handCursors.forEach((c) => { c.visible = false; });
    this.ghostMesh.visible = false;
  }

  showGhost(worldPos) {
    const p = this.mode === 'draw' ? worldPos : this.snapPoint(worldPos);
    this.ghostMesh.position.copy(p);
    this.ghostMesh.visible = true;
  }

  // ---- CREATION ACTIONS ----

  startStroke() {
    this.lastDrawPoint = null;
    this.activeStrokeGroup = new THREE.Group();
    this.activeStrokeGroup.userData = {
      kind: 'stroke',
      color: this.color,
      materialType: this.materialType,
      size: this.size,
      points: []
    };
    this.creations.add(this.activeStrokeGroup);
    this.pushUndo({ type: 'add', object: this.activeStrokeGroup });
    this.updateCount();
  }

  addStrokePoint(worldPos) {
    if (!this.activeStrokeGroup) this.startStroke();
    if (this.lastDrawPoint && worldPos.distanceTo(this.lastDrawPoint) < 0.14) return;

    const r = Math.max(0.06, 0.12 * this.size);
    const mat = this.buildMaterial();

    if (this.lastDrawPoint) {
      const curve = new THREE.LineCurve3(this.lastDrawPoint, worldPos);
      const segGeo = new THREE.TubeGeometry(curve, 1, r, 8, false);
      const seg = new THREE.Mesh(segGeo, mat);
      this.activeStrokeGroup.add(seg);
    }

    const joint = new THREE.Mesh(new THREE.SphereGeometry(r, 10, 10), mat);
    joint.position.copy(worldPos);
    this.activeStrokeGroup.add(joint);

    this.activeStrokeGroup.userData.points.push([worldPos.x, worldPos.y, worldPos.z]);
    this.lastDrawPoint = worldPos.clone();
  }

  endStroke() {
    if (this.activeStrokeGroup && this.activeStrokeGroup.children.length === 0) {
      this.creations.remove(this.activeStrokeGroup);
      this.undoStack.pop();
      this.updateCount();
    }
    this.activeStrokeGroup = null;
    this.lastDrawPoint = null;
  }

  placeBlockOrShape(worldPos, isBlock) {
    const pos = this.snapPoint(worldPos);
    const key = `${pos.x.toFixed(1)},${pos.y.toFixed(1)},${pos.z.toFixed(1)},${isBlock ? 'box' : this.shape}`;
    if (key === this.lastPlaceKey) return false;
    this.lastPlaceKey = key;

    const shapeName = isBlock ? 'box' : this.shape;
    const geo = this.buildShapeGeometry(shapeName, this.size);
    const mat = this.buildMaterial();
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(pos);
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
    this.pushUndo({ type: 'add', object: mesh });
    this.updateCount();
    return true;
  }

  resetPlaceDebounce() {
    this.lastPlaceKey = '';
  }

  eraseNear(worldPos, radius = 1.0) {
    const now = performance.now();
    if (now - this.lastEraseTime < 220) return false;

    let closest = null;
    let bestDist = radius;

    for (const child of this.creations.children) {
      const box = new THREE.Box3().setFromObject(child);
      const center = box.getCenter(new THREE.Vector3());
      const d = center.distanceTo(worldPos);
      if (d < bestDist || box.containsPoint(worldPos)) {
        bestDist = d;
        closest = child;
      }
    }

    if (closest) {
      this.creations.remove(closest);
      this.pushUndo({ type: 'remove', object: closest });
      this.updateCount();
      this.lastEraseTime = now;
      return true;
    }
    return false;
  }

  orbitByDelta(dx, dy) {
    const offset = this.camera.position.clone().sub(this.controls.target);
    const spherical = new THREE.Spherical().setFromVector3(offset);
    spherical.theta -= dx * 2.8;
    spherical.phi = Math.max(0.2, Math.min(Math.PI * 0.48, spherical.phi + dy * 2.0));
    offset.setFromSpherical(spherical);
    this.camera.position.copy(this.controls.target).add(offset);
    this.controls.update();
  }

  zoomByFactor(factor) {
    const offset = this.camera.position.clone().sub(this.controls.target);
    const nextLen = Math.max(3.0, Math.min(36, offset.length() * factor));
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
    if (this.undoStack.length > 80) this.undoStack.shift();
    this.redoStack = [];
  }

  undo() {
    const entry = this.undoStack.pop();
    if (!entry) return false;
    if (entry.type === 'add') {
      this.creations.remove(entry.object);
    } else if (entry.type === 'remove') {
      this.creations.add(entry.object);
    }
    this.redoStack.push(entry);
    this.updateCount();
    return true;
  }

  redo() {
    const entry = this.redoStack.pop();
    if (!entry) return false;
    if (entry.type === 'add') {
      this.creations.add(entry.object);
    } else if (entry.type === 'remove') {
      this.creations.remove(entry.object);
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
    this.updateCount();
  }

  // ---- STARTER SHOWCASE BUILD ----

  loadStarterBuild() {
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

    // Base plinth
    add('cylinder', [0, 0.4, 0], 4.2, 'stone', '#64748b');
    add('box', [0, 1.0, 0], 1.2, 'metal', '#334155');
    // 4 Corner pillars
    [[-2, 1.6, -2], [2, 1.6, -2], [-2, 1.6, 2], [2, 1.6, 2]].forEach((p) => {
      add('cylinder', p, 0.9, 'metal', '#94a3b8');
      add('cone', [p[0], p[1] + 1.0, p[2]], 0.7, 'neon', '#00f0ff');
    });
    // Cross arches
    add('arch', [0, 1.9, 0], 2.2, 'glass', '#00f0ff', [0, 0, 0]);
    add('arch', [0, 1.9, 0], 2.2, 'glass', '#00f0ff', [0, Math.PI / 2, 0]);
    // Glowing core & orbital rings
    add('sphere', [0, 2.7, 0], 1.0, 'neon', '#ffaa2b');
    add('torus', [0, 2.7, 0], 1.9, 'neon', '#00f0ff', [Math.PI / 3, 0, 0]);
    add('torus', [0, 2.7, 0], 2.3, 'neon', '#8b5cf6', [-Math.PI / 4, Math.PI / 6, 0]);
    // Spire
    add('pyramid', [0, 4.3, 0], 1.1, 'metal', '#fde047');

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
          kind: 'mesh',
          shape: item.shape,
          size: item.size,
          color: item.color,
          materialType: item.materialType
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
            const curve = new THREE.LineCurve3(prev, p);
            grp.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 1, r, 8, false), mat));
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

  // ---- EXPORT .GLB & .OBJ ----

  exportGLB() {
    return new Promise((resolve, reject) => {
      const exporter = new GLTFExporter();
      exporter.parse(
        this.creations,
        (result) => {
          const blob = new Blob([result], { type: 'model/gltf-binary' });
          this.triggerDownload(blob, `aether-creation-${Date.now()}.glb`);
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
    const blob = new Blob([objText], { type: 'text/plain' });
    this.triggerDownload(blob, `aether-creation-${Date.now()}.obj`);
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

  // ---- MOUSE RAYCAST HELPER ----

  getPointerWorldPos(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);

    // Intersect virtual plane facing camera at current depthZ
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
    this.controls.update();
    if (this.particles) {
      this.particles.rotation.y += 0.0005;
    }
    this.renderer.render(this.scene, this.camera);
  }
}
