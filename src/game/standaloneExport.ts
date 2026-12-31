// Generates a complete, self-contained single-file HTML5 3D open-world car driving game
// using CDN import maps (Three.js + Cannon-es) so users can save it as cargame.html and double-click to play.

export function downloadStandaloneHtml(): void {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0, user-scalable=no" />
<title>Apex Horizon — Standalone 3D Supercar</title>
<style>
  html,body{margin:0;height:100%;overflow:hidden;background:#0b0e14;font-family:system-ui,-apple-system,sans-serif;color:#fff;user-select:none}
  #hud{position:fixed;inset:0;pointer-events:none;padding:18px;display:flex;flex-direction:column;justify-content:space-between}
  .row{display:flex;justify-content:space-between;align-items:flex-start}
  .btn{pointer-events:auto;background:rgba(14,19,28,.82);color:#fff;border:1px solid rgba(255,255,255,.22);padding:8px 13px;border-radius:8px;cursor:pointer;font-size:13px;font-weight:600}
  .btn:hover{background:rgba(30,40,56,.95)}
  #speedCard{background:rgba(11,15,22,.82);border:1px solid rgba(255,255,255,.16);padding:14px 20px;border-radius:12px;text-align:right}
  #speed{font-size:48px;font-weight:800;line-height:1;font-variant-numeric:tabular-nums;color:#f8fafc}
  #gear{font-size:20px;font-weight:700;color:#f59e0b;margin-left:10px}
  #rpmWrap{height:6px;width:150px;background:rgba(255,255,255,.14);border-radius:99px;overflow:hidden;margin-top:8px}
  #rpmBar{height:100%;width:12%;background:#22d3ee;transition:width 60ms linear}
  #touch{display:none;pointer-events:auto;justify-content:space-between;width:100%;padding-bottom:6px}
  @media (pointer:coarse),(max-width:768px){#touch{display:flex}}
  .tbtn{width:62px;height:62px;border-radius:14px;background:rgba(14,19,28,.75);border:1px solid rgba(255,255,255,.25);color:#fff;font-size:20px;font-weight:700}
  #hint{font-size:12px;opacity:.75;background:rgba(11,15,22,.6);padding:6px 12px;border-radius:99px}
</style>
<script type="importmap">
{
  "imports": {
    "three": "https://cdn.jsdelivr.net/npm/three@0.172.0/build/three.module.js",
    "three/addons/": "https://cdn.jsdelivr.net/npm/three@0.172.0/examples/jsm/",
    "cannon-es": "https://cdn.jsdelivr.net/npm/cannon-es@0.20.0/dist/cannon-es.js"
  }
}
</script>
</head>
<body>
<div id="hud">
  <div class="row">
    <div style="font-weight:800;letter-spacing:0.14em;font-size:16px">APEX HORIZON</div>
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <label class="btn">Upload .GLB Car<input id="glbInput" type="file" accept=".glb,.gltf" hidden /></label>
      <button class="btn" id="camBtn">Camera [C]</button>
      <button class="btn" id="resetBtn">Reset [R]</button>
      <button class="btn" id="muteBtn">Audio [M]</button>
    </div>
  </div>
  <div style="display:flex;flex-direction:column;gap:12px;align-items:flex-end">
    <div id="touch">
      <div style="display:flex;gap:8px"><button class="tbtn" id="tl">&#9664;</button><button class="tbtn" id="tr">&#9654;</button></div>
      <div style="display:flex;gap:8px"><button class="tbtn" id="td">D</button><button class="tbtn" id="tb">B</button><button class="tbtn" id="tg">G</button></div>
    </div>
    <div class="row" style="width:100%;align-items:flex-end">
      <div id="hint">WASD / Arrows Drive · Space Drift · C Camera · R Reset</div>
      <div id="speedCard">
        <div><span id="speed">0</span><span style="font-size:12px;opacity:.7;margin-left:4px">KM/H</span><span id="gear">N</span></div>
        <div id="rpmWrap"><div id="rpmBar"></div></div>
      </div>
    </div>
  </div>
</div>
<script type="module">
import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Sky } from 'three/addons/objects/Sky.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0xe6c8a8, 0.0014);
const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.25, 1100);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
pmrem.dispose();

const sky = new Sky(); sky.scale.setScalar(950); scene.add(sky);
const sunDir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(79), THREE.MathUtils.degToRad(132));
sky.material.uniforms.turbidity.value = 6.5;
sky.material.uniforms.rayleigh.value = 1.8;
sky.material.uniforms.sunPosition.value.copy(sunDir);

const hemi = new THREE.HemisphereLight(0x89b4e8, 0x6b563e, 1.1); scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffd2a0, 3.0); sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024); sun.shadow.camera.left = -40; sun.shadow.camera.right = 40;
sun.shadow.camera.top = 40; sun.shadow.camera.bottom = -40; scene.add(sun); scene.add(sun.target);

// Procedural asphalt road texture
const ac = document.createElement('canvas'); ac.width = 512; ac.height = 1024;
const actx = ac.getContext('2d'); actx.fillStyle = '#2d3138'; actx.fillRect(0, 0, 512, 1024);
for (let i = 0; i < 18000; i++) { const v = 35 + Math.random()*38|0; actx.fillStyle = 'rgb('+v+','+v+','+(v+2)+')'; actx.fillRect(Math.random()*512, Math.random()*1024, 2, 2); }
actx.fillStyle = '#e5e7eb'; actx.fillRect(26, 0, 10, 1024); actx.fillRect(476, 0, 10, 1024);
actx.fillStyle = '#d99e26'; actx.fillRect(248, 0, 6, 1024); actx.fillRect(258, 0, 6, 1024);
const roadTex = new THREE.CanvasTexture(ac); roadTex.colorSpace = THREE.SRGBColorSpace; roadTex.wrapT = THREE.RepeatWrapping;

// Terrain
const groundGeo = new THREE.PlaneGeometry(900, 900); groundGeo.rotateX(-Math.PI/2);
const ground = new THREE.Mesh(groundGeo, new THREE.MeshStandardMaterial({ color: 0x627046, roughness: 0.94 }));
ground.receiveShadow = true; scene.add(ground);

// Highway loop
const pts = [[0,-145],[95,-140],[165,-75],[175,25],[115,118],[22,152],[-88,134],[-160,66],[-168,-42],[-108,-124]].map(p=>new THREE.Vector3(p[0],0,p[1]));
const curve = new THREE.CatmullRomCurve3(pts, true);
const rLen = curve.getLength(), segs = 220, rv = [], ru = [], ri = [];
const up = new THREE.Vector3(0,1,0), p = new THREE.Vector3(), t = new THREE.Vector3(), r = new THREE.Vector3();
for (let i = 0; i <= segs; i++) {
  const f = i / segs; curve.getPointAt(f, p); curve.getTangentAt(f, t).normalize(); r.crossVectors(t, up).normalize();
  rv.push(p.x-r.x*10.5, 0.04, p.z-r.z*10.5, p.x+r.x*10.5, 0.04, p.z+r.z*10.5);
  ru.push(0, f*rLen/14, 1, f*rLen/14);
  if (i < segs) { const b = i*2; ri.push(b,b+2,b+1,b+1,b+2,b+3); }
}
const rGeo = new THREE.BufferGeometry();
rGeo.setAttribute('position', new THREE.Float32BufferAttribute(rv, 3));
rGeo.setAttribute('uv', new THREE.Float32BufferAttribute(ru, 2));
rGeo.setIndex(ri); rGeo.computeVertexNormals();
const road = new THREE.Mesh(rGeo, new THREE.MeshStandardMaterial({ map: roadTex, roughness: 0.85 }));
road.receiveShadow = true; scene.add(road);

// Layered trees
for (let i = 0; i < 120; i++) {
  const a = Math.random()*Math.PI*2, rad = 85 + Math.random()*190;
  const x = Math.cos(a)*rad, z = Math.sin(a)*rad;
  const tree = new THREE.Group(); tree.position.set(x, 0, z);
  const tr = new THREE.Mesh(new THREE.CylinderGeometry(0.22,0.4,4,6), new THREE.MeshStandardMaterial({color:0x4f3a28})); tr.position.y=2; tree.add(tr);
  const l1 = new THREE.Mesh(new THREE.ConeGeometry(2.5,5,7), new THREE.MeshStandardMaterial({color:0x334d2e})); l1.position.y=5; tree.add(l1);
  const l2 = new THREE.Mesh(new THREE.ConeGeometry(1.8,4,7), new THREE.MeshStandardMaterial({color:0x3d5e34})); l2.position.y=7.5; tree.add(l2);
  scene.add(tree);
}

// Sculpted Supercar (NO BoxGeometry!)
const carRoot = new THREE.Group(); scene.add(carRoot);
const paintMat = new THREE.MeshPhysicalMaterial({ color: 0xd92626, metalness: 0.72, roughness: 0.24, clearcoat: 1, clearcoatRoughness: 0.06 });
const glassMat = new THREE.MeshPhysicalMaterial({ color: 0x0e1824, roughness: 0.06, clearcoat: 1, transparent: true, opacity: 0.84 });
const carbonMat = new THREE.MeshPhysicalMaterial({ color: 0x1a1d24, metalness: 0.4, roughness: 0.32, clearcoat: 0.6 });
const shape = new THREE.Shape();
shape.moveTo(-2.16,0.28); shape.lineTo(2.14,0.22); shape.quadraticCurveTo(2.36,0.24,2.34,0.42);
shape.bezierCurveTo(2.26,0.62,1.88,0.78,1.18,0.85); shape.bezierCurveTo(0.84,0.88,0.56,1.02,0.34,1.18);
shape.bezierCurveTo(0.18,1.24,-0.32,1.25,-0.62,1.16); shape.bezierCurveTo(-1.12,1.02,-1.68,0.96,-2.06,0.9);
shape.quadraticCurveTo(-2.22,0.86,-2.24,0.62); shape.lineTo(-2.16,0.28);
const bodyGeo = new THREE.ExtrudeGeometry(shape, { depth: 1.5, bevelEnabled: true, bevelThickness: 0.22, bevelSize: 0.08, bevelSegments: 5 });
bodyGeo.translate(0,0,-0.75); bodyGeo.rotateY(-Math.PI/2);
const bodyMesh = new THREE.Mesh(bodyGeo, paintMat); bodyMesh.castShadow = true; carRoot.add(bodyMesh);
const cShape = new THREE.Shape(); cShape.moveTo(-0.98,0.88); cShape.lineTo(0.84,0.84);
cShape.bezierCurveTo(0.62,1.02,0.38,1.19,0.14,1.24); cShape.bezierCurveTo(-0.24,1.28,-0.68,1.18,-0.98,0.96); cShape.closePath();
const cGeo = new THREE.ExtrudeGeometry(cShape, { depth: 1.24, bevelEnabled: true, bevelThickness: 0.12, bevelSize: 0.03, bevelSegments: 4 });
cGeo.translate(0,0,-0.62); cGeo.rotateY(-Math.PI/2);
carRoot.add(new THREE.Mesh(cGeo, glassMat));
const wheels = [];
const tireMat = new THREE.MeshStandardMaterial({ color: 0x17191d, roughness: 0.88 });
const rimMat = new THREE.MeshStandardMaterial({ color: 0xd9e0ea, metalness: 0.92, roughness: 0.18 });
for (let i = 0; i < 4; i++) {
  const piv = new THREE.Group(), spin = new THREE.Group(); piv.add(spin);
  const wMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.36,0.36,0.28,24).rotateZ(Math.PI/2), tireMat);
  const rMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.24,0.24,0.3,16).rotateZ(Math.PI/2), rimMat);
  spin.add(wMesh, rMesh); carRoot.add(piv); wheels.push({ piv, spin });
}

// Physics
const world = new CANNON.World({ gravity: new CANNON.Vec3(0,-14.5,0) });
const gBody = new CANNON.Body({ mass: 0 }); gBody.addShape(new CANNON.Plane()); gBody.quaternion.setFromEuler(-Math.PI/2,0,0); gBody.position.y = 0.04; world.addBody(gBody);
const cBody = new CANNON.Body({ mass: 1380 }); cBody.addShape(new CANNON.Box(new CANNON.Vec3(0.95,0.36,2.2))); cBody.linearDamping = 0.05; cBody.angularDamping = 0.4;
const sp = curve.getPointAt(0), st = curve.getTangentAt(0).normalize();
cBody.position.set(sp.x, 1.1, sp.z); cBody.quaternion.setFromEuler(0, Math.atan2(st.x, st.z), 0);
const vehicle = new CANNON.RaycastVehicle({ chassisBody: cBody, indexRightAxis: 0, indexUpAxis: 1, indexForwardAxis: 2 });
[[0.9,-0.05,1.36],[-0.9,-0.05,1.36],[0.93,-0.05,-1.38],[-0.93,-0.05,-1.38]].forEach(([x,y,z],i)=>{
  vehicle.addWheel({ radius:0.36, directionLocal:new CANNON.Vec3(0,-1,0), suspensionStiffness:42, suspensionRestLength:0.36, frictionSlip:i<2?2.6:2.1, dampingRelaxation:3, dampingCompression:4.6, maxSuspensionForce:100000, rollInfluence:0.16, axleLocal:new CANNON.Vec3(-1,0,0), chassisConnectionPointLocal:new CANNON.Vec3(x,y,z), maxSuspensionTravel:0.28 });
});
vehicle.addToWorld(world);

// Audio
let actx2, osc, gain, muted = false;
function unlockAudio(){
  if (actx2) return;
  actx2 = new AudioContext(); osc = actx2.createOscillator(); gain = actx2.createGain();
  osc.type = 'sawtooth'; osc.frequency.value = 55; gain.gain.value = 0.05;
  const f = actx2.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 400;
  osc.connect(f); f.connect(gain); gain.connect(actx2.destination); osc.start();
}

const keys = new Set(), touch = { g:false, b:false, l:false, r:false, d:false };
let camMode = 0, steer = 0;
addEventListener('keydown', e => { unlockAudio(); if(e.code==='KeyC') camMode=(camMode+1)%3; if(e.code==='KeyR'){cBody.position.set(sp.x,1.3,sp.z);cBody.velocity.set(0,0,0);cBody.angularVelocity.set(0,0,0);} if(e.code==='KeyM'){muted=!muted; if(gain) gain.gain.value=muted?0:0.05;} keys.add(e.code); });
addEventListener('keyup', e => keys.delete(e.code));
document.getElementById('camBtn').onclick = () => camMode = (camMode + 1) % 3;
document.getElementById('resetBtn').onclick = () => { cBody.position.set(sp.x,1.3,sp.z);cBody.velocity.set(0,0,0);cBody.angularVelocity.set(0,0,0); };
document.getElementById('muteBtn').onclick = () => { unlockAudio(); muted=!muted; if(gain) gain.gain.value=muted?0:0.05; };
['tl','tr','tg','tb','td'].forEach(id=>{const el=document.getElementById(id),k=id[1];el.onpointerdown=()=>{unlockAudio();touch[k]=true};el.onpointerup=el.onpointerleave=()=>touch[k]=false;});

document.getElementById('glbInput').onchange = async (e) => {
  const file = e.target.files?.[0]; if(!file) return;
  const buf = await file.arrayBuffer();
  new GLTFLoader().parse(buf, '', gltf => {
    const m = gltf.scene, box = new THREE.Box3().setFromObject(m), sz = box.getSize(new THREE.Vector3()), ct = box.getCenter(new THREE.Vector3());
    const sc = 4.6 / Math.max(sz.x, sz.z, 0.01); m.scale.setScalar(sc);
    m.position.set(-ct.x*sc, -box.min.y*sc - 0.52, -ct.z*sc);
    carRoot.clear(); carRoot.add(m);
  });
};

addEventListener('resize', () => { camera.aspect = innerWidth/innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });
const camPos = new THREE.Vector3(sp.x, 4, sp.z - 8), fwd = new THREE.Vector3(), q = new THREE.Quaternion();
const speedEl = document.getElementById('speed'), gearEl = document.getElementById('gear'), rpmEl = document.getElementById('rpmBar');

let last = performance.now();
function loop(now){
  requestAnimationFrame(loop);
  const dt = Math.min((now - last)/1000, 0.05); last = now;
  const gas = keys.has('KeyW')||keys.has('ArrowUp')||touch.g;
  const brk = keys.has('KeyS')||keys.has('ArrowDown')||touch.b;
  const l = keys.has('KeyA')||keys.has('ArrowLeft')||touch.l;
  const r = keys.has('KeyD')||keys.has('ArrowRight')||touch.r;
  const hb = keys.has('Space')||touch.d;

  steer += (((l?1:0)-(r?1:0))*0.48 - steer) * Math.min(1, dt*8);
  vehicle.setSteeringValue(steer, 0); vehicle.setSteeringValue(steer, 1);
  const ef = gas ? 6200 : brk ? -3200 : 0;
  [0,1,2,3].forEach(i => { vehicle.applyEngineForce(ef*(i<2?0.35:0.85), i); vehicle.setBrake(hb && i>=2 ? 120 : 0, i); });
  world.step(1/60, dt, 3);

  carRoot.position.copy(cBody.position); carRoot.quaternion.copy(cBody.quaternion);
  vehicle.wheelInfos.forEach((wi, i) => {
    vehicle.updateWheelTransform(i);
    if (wheels[i] && carRoot.children.includes(wheels[i].piv)) {
      const lp = carRoot.worldToLocal(new THREE.Vector3(wi.worldTransform.position.x, wi.worldTransform.position.y, wi.worldTransform.position.z));
      wheels[i].piv.position.copy(lp); wheels[i].piv.rotation.y = wi.steering; wheels[i].spin.rotation.x = wi.rotation;
    }
  });

  q.copy(cBody.quaternion); fwd.set(0,0,1).applyQuaternion(q).normalize();
  const kmh = Math.round(Math.hypot(cBody.velocity.x, cBody.velocity.z)*3.6);
  speedEl.textContent = kmh;
  gearEl.textContent = kmh < 2 ? 'N' : String(Math.min(6, 1 + Math.floor(kmh/48)));
  const rpmPct = Math.min(100, 12 + ((kmh % 48) / 48) * 85);
  rpmEl.style.width = rpmPct + '%';
  if (osc && !muted) osc.frequency.setTargetAtTime(52 + (rpmPct/100)*175, actx2.currentTime, 0.04);

  if (camMode === 0) {
    camPos.lerp(new THREE.Vector3(cBody.position.x - fwd.x*7.2, cBody.position.y + 2.5, cBody.position.z - fwd.z*7.2), 1 - Math.exp(-8*dt));
    camera.position.copy(camPos); camera.lookAt(cBody.position.x+fwd.x*5, cBody.position.y+1, cBody.position.z+fwd.z*5);
  } else if (camMode === 1) {
    camera.position.set(cBody.position.x+fwd.x*0.35, cBody.position.y+1.06, cBody.position.z+fwd.z*0.35);
    camera.lookAt(camera.position.x+fwd.x*20, camera.position.y-0.7, camera.position.z+fwd.z*20);
  } else {
    const a = now * 0.0005;
    camera.position.set(cBody.position.x+Math.sin(a)*8, cBody.position.y+3.2, cBody.position.z+Math.cos(a)*8);
    camera.lookAt(cBody.position.x, cBody.position.y+0.8, cBody.position.z);
  }
  sun.position.set(cBody.position.x+sunDir.x*60, 50, cBody.position.z+sunDir.z*60); sun.target.position.copy(cBody.position);
  renderer.render(scene, camera);
}
requestAnimationFrame(loop);
</script>
</body>
</html>`;

  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'cargame.html';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
