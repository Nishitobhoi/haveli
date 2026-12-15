// Paneli Haveli — scroll-driven 3D hero.
// Scroll phase 1: the hero image grows until it fills the whole screen.
// Scroll phase 2: the haveli (Blender model) turns a full 360°.
// Then the pin releases and the rest of the website scrolls normally.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const pin = document.getElementById('heroPin');
const stage = document.getElementById('stage');
const art = document.getElementById('heroArt');
const canvas = document.getElementById('haveli3d');
const ui = document.getElementById('stageUi');
const degEl = document.getElementById('stDeg');
const bar = document.getElementById('stBar');
const hdr = document.getElementById('hdr');

const GROW_END = 0.2;      // share of the pinned scroll used to grow the image
const TURN_START = 0.24;   // the turn starts just after
const TURN_END = 0.96;     // small hold at the end before the page moves on

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const ease = t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

function webglOK() {
  try { const c = document.createElement('canvas'); return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl'))); }
  catch { return false; }
}

if (pin && webglOK()) init();

function init() {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 400);

  // Light: warm evening sun from the front-left, cool sky fill, vermilion rim from behind.
  scene.add(new THREE.HemisphereLight(0xfff1dc, 0x3a2a22, 1.25));
  const sun = new THREE.DirectionalLight(0xffd9aa, 2.6);
  sun.position.set(-9, 14, 12);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12, near: 1, far: 50 });
  sun.shadow.bias = -0.0005;
  scene.add(sun);
  const rim = new THREE.DirectionalLight(0xff5a36, 2.2);
  rim.position.set(6, 6, -12);
  scene.add(rim);

  // Ground: soft warm glow + received shadow.
  const glowTex = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 256;
    const g = c.getContext('2d'), gr = g.createRadialGradient(128, 128, 0, 128, 128, 128);
    gr.addColorStop(0, 'rgba(227,161,58,0.55)'); gr.addColorStop(0.45, 'rgba(200,52,27,0.22)'); gr.addColorStop(1, 'rgba(20,19,17,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  })();
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(26, 26), new THREE.MeshBasicMaterial({ map: glowTex, transparent: true, depthWrite: false }));
  glow.rotation.x = -Math.PI / 2; glow.position.y = 0.005;
  scene.add(glow);
  const shadowFloor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.ShadowMaterial({ opacity: 0.45 }));
  shadowFloor.rotation.x = -Math.PI / 2; shadowFloor.position.y = 0.01; shadowFloor.receiveShadow = true;
  scene.add(shadowFloor);

  const turntable = new THREE.Group();
  scene.add(turntable);

  let W = 1, H = 1, radius = 7, centerY = 3.5, baseDist = 30;
  let target = 0, current = 0, running = false, ready = false;

  function fit() {
    // Distance at which the model's bounding sphere fits the full screen, in both directions.
    const vf = THREE.MathUtils.degToRad(camera.fov);
    const hf = 2 * Math.atan(Math.tan(vf / 2) * camera.aspect);
    baseDist = radius / Math.sin(Math.min(vf, hf) / 2) * 0.98;
  }

  function resize() {
    W = stage.clientWidth; H = stage.clientHeight;
    renderer.setSize(W, H, false);
    camera.aspect = W / H;
    fit();
    update(true);
  }

  function progress() {
    const r = pin.getBoundingClientRect();
    const total = pin.offsetHeight - window.innerHeight;
    return total > 0 ? clamp(-r.top / total) : 0;
  }

  function update() {
    const p = current;
    const e = ease(clamp(p / GROW_END));
    const turn = clamp((p - TURN_START) / (TURN_END - TURN_START));

    // Window rectangle: from the hero image's box to the whole screen.
    const s = stage.getBoundingClientRect(), a = art.getBoundingClientRect();
    const x0 = lerp(a.left - s.left, 0, e), y0 = lerp(a.top - s.top, 0, e);
    const x1 = lerp(a.right - s.left, W, e), y1 = lerp(a.bottom - s.top, H, e);
    const rad = lerp(4, 0, e);
    stage.style.clipPath = `inset(${y0}px ${W - x1}px ${H - y1}px ${x0}px round ${rad}px)`;

    // Camera: keep the model centred and fitted inside that window.
    const ww = x1 - x0, wh = y1 - y0;
    camera.zoom = Math.max(0.05, Math.min(ww / W, wh / H));
    camera.setViewOffset(W, H, W / 2 - (x0 + ww / 2), H / 2 - (y0 + wh / 2), W, H);
    const lift = lerp(0.42, 0.3, e);
    camera.position.set(0, centerY + radius * lift, baseDist);
    camera.lookAt(0, centerY * 0.92, 0);
    camera.updateProjectionMatrix();

    // Turn: a slight three-quarter view at rest, then one full turn back to the front.
    turntable.rotation.y = lerp(-0.42, 0, e) - turn * Math.PI * 2;

    ui.style.opacity = clamp((e - 0.55) / 0.45).toFixed(3);
    degEl.textContent = String(Math.round(turn * 360)).padStart(3, '0');
    bar.style.width = (turn * 100).toFixed(2) + '%';
    hdr.classList.toggle('on-dark', e > 0.6 && p < 0.999);

    renderer.render(scene, camera);
  }

  function loop() {
    const d = target - current;
    current = Math.abs(d) < 0.0004 ? target : current + d * 0.14;
    update();
    if (current !== target) requestAnimationFrame(loop); else running = false;
  }
  function kick() {
    if (!ready) return;
    target = progress();
    if (!running) { running = true; requestAnimationFrame(loop); }
  }

  new GLTFLoader().load('/models/haveli.glb', gltf => {
    const model = gltf.scene;
    model.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    const box = new THREE.Box3().setFromObject(model);
    const c = box.getCenter(new THREE.Vector3());
    model.position.set(-c.x, -box.min.y, -c.z);
    turntable.add(model);
    const size = box.getSize(new THREE.Vector3());
    radius = Math.max(Math.hypot(size.x, size.z) / 2, size.y / 2) * 1.02;
    centerY = size.y / 2;

    pin.classList.remove('no3d');        // only now does the page get the extra scroll length
    ready = true;
    resize();
    current = target = progress();
    update();
    stage.classList.add('ready');
  }, undefined, err => console.warn('3D model could not be loaded; showing the illustration instead.', err));

  window.addEventListener('scroll', kick, { passive: true });
  window.addEventListener('resize', () => { if (ready) resize(); });
}
