import * as THREE from 'three';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface ProceduralTextures {
  asphaltMap: THREE.CanvasTexture;
  asphaltBump: THREE.CanvasTexture;
  asphaltRough: THREE.CanvasTexture;
  puddleAlpha: THREE.CanvasTexture;
  terrainMap: THREE.CanvasTexture;
  terrainBump: THREE.CanvasTexture;
  tireBump: THREE.CanvasTexture;
  curbMap: THREE.CanvasTexture;
  carPanelBump: THREE.CanvasTexture;
  carFlakeBump: THREE.CanvasTexture;
  neonSigns: THREE.CanvasTexture[];
  glowSprite: THREE.CanvasTexture;
  buildingMaps: THREE.CanvasTexture[];
  contactShadow: THREE.CanvasTexture;
  smokeSprite: THREE.CanvasTexture;
  dispose: () => void;
}

export function createProceduralTextures(maxAnisotropy: number): ProceduralTextures {
  const aniso = Math.min(8, Math.max(1, maxAnisotropy));

  // 1. High-detail wet asphalt highway albedo + bump + roughness + puddle mirror alpha
  const asphaltW = 512;
  const asphaltH = 1024;
  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = asphaltW;
  albedoCanvas.height = asphaltH;
  const aCtx = albedoCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = asphaltW;
  bumpCanvas.height = asphaltH;
  const bCtx = bumpCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = asphaltW;
  roughCanvas.height = asphaltH;
  const rCtx = roughCanvas.getContext('2d')!;

  const puddleCanvas = document.createElement('canvas');
  puddleCanvas.width = asphaltW;
  puddleCanvas.height = asphaltH;
  const pCtx = puddleCanvas.getContext('2d')!;

  const rand = mulberry32(4217);

  // Dark rich wet tarmac base
  aCtx.fillStyle = '#141820';
  aCtx.fillRect(0, 0, asphaltW, asphaltH);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, asphaltW, asphaltH);
  rCtx.fillStyle = '#787878';
  rCtx.fillRect(0, 0, asphaltW, asphaltH);
  // White = opaque tarmac, soft gray = subtle puddle window showing dark planar Reflector beneath!
  pCtx.fillStyle = '#f5f5f5';
  pCtx.fillRect(0, 0, asphaltW, asphaltH);

  // Worn tire track bands along each lane (glossier & slightly darker)
  const laneCenters = [0.28, 0.72];
  for (const lc of laneCenters) {
    for (const offset of [-0.075, 0.075]) {
      const grad = aCtx.createLinearGradient((lc + offset - 0.048) * asphaltW, 0, (lc + offset + 0.048) * asphaltW, 0);
      grad.addColorStop(0, 'rgba(8, 10, 14, 0)');
      grad.addColorStop(0.5, 'rgba(8, 10, 14, 0.5)');
      grad.addColorStop(1, 'rgba(8, 10, 14, 0)');
      aCtx.fillStyle = grad;
      aCtx.fillRect(0, 0, asphaltW, asphaltH);

      const rGrad = rCtx.createLinearGradient((lc + offset - 0.05) * asphaltW, 0, (lc + offset + 0.05) * asphaltW, 0);
      rGrad.addColorStop(0, 'rgba(40, 40, 40, 0)');
      rGrad.addColorStop(0.5, 'rgba(24, 24, 24, 0.85)');
      rGrad.addColorStop(1, 'rgba(40, 40, 40, 0)');
      rCtx.fillStyle = rGrad;
      rCtx.fillRect(0, 0, asphaltW, asphaltH);

      const pGrad = pCtx.createLinearGradient((lc + offset - 0.05) * asphaltW, 0, (lc + offset + 0.05) * asphaltW, 0);
      pGrad.addColorStop(0, 'rgba(180, 180, 180, 0)');
      pGrad.addColorStop(0.5, 'rgba(165, 165, 165, 0.6)');
      pGrad.addColorStop(1, 'rgba(180, 180, 180, 0)');
      pCtx.fillStyle = pGrad;
      pCtx.fillRect(0, 0, asphaltW, asphaltH);
    }
  }

  // Organic rain puddles reflecting street lights & neon signs subtly
  for (let i = 0; i < 38; i++) {
    const px = 44 + rand() * (asphaltW - 88);
    const py = rand() * asphaltH;
    const rx = 26 + rand() * 72;
    const ry = 42 + rand() * 140;

    // Puddle mirror cutout in alpha map (tile seamlessly top/bottom)
    for (const yOff of [-asphaltH, 0, asphaltH]) {
      pCtx.save();
      pCtx.translate(px, py + yOff);
      pCtx.scale(rx, ry);
      const pg = pCtx.createRadialGradient(0, 0, 0.1, 0, 0, 1);
      pg.addColorStop(0, 'rgba(115, 115, 115, 0.78)');
      pg.addColorStop(0.65, 'rgba(160, 160, 160, 0.45)');
      pg.addColorStop(1, 'rgba(245, 245, 245, 0)');
      pCtx.fillStyle = pg;
      pCtx.beginPath();
      pCtx.arc(0, 0, 1, 0, Math.PI * 2);
      pCtx.fill();
      pCtx.restore();

      rCtx.save();
      rCtx.translate(px, py + yOff);
      rCtx.scale(rx, ry);
      const rg = rCtx.createRadialGradient(0, 0, 0.1, 0, 0, 1);
      rg.addColorStop(0, 'rgba(12, 12, 12, 0.95)');
      rg.addColorStop(0.7, 'rgba(30, 30, 30, 0.5)');
      rg.addColorStop(1, 'rgba(120, 120, 120, 0)');
      rCtx.fillStyle = rg;
      rCtx.beginPath();
      rCtx.arc(0, 0, 1, 0, Math.PI * 2);
      rCtx.fill();
      rCtx.restore();
    }
  }

  // Asphalt aggregate speckle
  for (let i = 0; i < 38000; i++) {
    const x = rand() * asphaltW;
    const y = rand() * asphaltH;
    const v = 22 + Math.floor(rand() * 34);
    const sz = rand() < 0.85 ? 1.5 : 2.5;
    aCtx.fillStyle = `rgb(${v},${v + 1},${v + 4})`;
    aCtx.fillRect(x, y, sz, sz);

    const bv = 80 + Math.floor(rand() * 95);
    bCtx.fillStyle = `rgb(${bv},${bv},${bv})`;
    bCtx.fillRect(x, y, sz, sz);
  }

  // Crisp solid white shoulder lines
  aCtx.fillStyle = '#e5e7eb';
  aCtx.fillRect(asphaltW * 0.052, 0, 10, asphaltH);
  aCtx.fillRect(asphaltW * 0.948 - 10, 0, 10, asphaltH);
  pCtx.fillStyle = '#f5f5f5';
  pCtx.fillRect(asphaltW * 0.052, 0, 10, asphaltH);
  pCtx.fillRect(asphaltW * 0.948 - 10, 0, 10, asphaltH);

  // Double amber center divider
  aCtx.fillStyle = '#f59e0b';
  aCtx.fillRect(asphaltW * 0.5 - 10, 0, 6, asphaltH);
  aCtx.fillRect(asphaltW * 0.5 + 4, 0, 6, asphaltH);
  pCtx.fillStyle = '#f5f5f5';
  pCtx.fillRect(asphaltW * 0.5 - 10, 0, 6, asphaltH);
  pCtx.fillRect(asphaltW * 0.5 + 4, 0, 6, asphaltH);

  // Dashed lane guides
  aCtx.fillStyle = 'rgba(235, 238, 244, 0.82)';
  pCtx.fillStyle = '#eeeeee';
  for (let y = 20; y < asphaltH; y += 128) {
    aCtx.fillRect(asphaltW * 0.27 - 3, y, 6, 56);
    aCtx.fillRect(asphaltW * 0.73 - 3, y, 6, 56);
    pCtx.fillRect(asphaltW * 0.27 - 3, y, 6, 56);
    pCtx.fillRect(asphaltW * 0.73 - 3, y, 6, 56);
  }

  // Faint tar crack lines
  aCtx.strokeStyle = 'rgba(8, 10, 14, 0.55)';
  aCtx.lineWidth = 1.4;
  for (let c = 0; c < 6; c++) {
    let cx = rand() * asphaltW;
    let cy = rand() * asphaltH;
    aCtx.beginPath();
    aCtx.moveTo(cx, cy);
    for (let s = 0; s < 7; s++) {
      cx += (rand() - 0.5) * 28;
      cy += rand() * 32;
      aCtx.lineTo(cx, cy);
    }
    aCtx.stroke();
  }

  const asphaltMap = new THREE.CanvasTexture(albedoCanvas);
  asphaltMap.colorSpace = THREE.SRGBColorSpace;
  asphaltMap.wrapS = THREE.ClampToEdgeWrapping;
  asphaltMap.wrapT = THREE.RepeatWrapping;
  asphaltMap.anisotropy = aniso;

  const asphaltBump = new THREE.CanvasTexture(bumpCanvas);
  asphaltBump.wrapS = THREE.ClampToEdgeWrapping;
  asphaltBump.wrapT = THREE.RepeatWrapping;
  asphaltBump.anisotropy = aniso;

  const asphaltRough = new THREE.CanvasTexture(roughCanvas);
  asphaltRough.wrapS = THREE.ClampToEdgeWrapping;
  asphaltRough.wrapT = THREE.RepeatWrapping;
  asphaltRough.anisotropy = aniso;

  const puddleAlpha = new THREE.CanvasTexture(puddleCanvas);
  puddleAlpha.wrapS = THREE.ClampToEdgeWrapping;
  puddleAlpha.wrapT = THREE.RepeatWrapping;
  puddleAlpha.anisotropy = aniso;

  // 2. Terrain grass / dark nocturnal volcanic scrub texture
  const terrSize = 512;
  const terrCanvas = document.createElement('canvas');
  terrCanvas.width = terrSize;
  terrCanvas.height = terrSize;
  const tCtx = terrCanvas.getContext('2d')!;

  const terrBumpCanvas = document.createElement('canvas');
  terrBumpCanvas.width = terrSize;
  terrBumpCanvas.height = terrSize;
  const tbCtx = terrBumpCanvas.getContext('2d')!;

  tCtx.fillStyle = '#475438';
  tCtx.fillRect(0, 0, terrSize, terrSize);
  tbCtx.fillStyle = '#7e7e7e';
  tbCtx.fillRect(0, 0, terrSize, terrSize);

  const tRand = mulberry32(991);
  for (let i = 0; i < 480; i++) {
    const x = tRand() * terrSize;
    const y = tRand() * terrSize;
    const r = 14 + tRand() * 44;
    const g = tRand();
    tCtx.fillStyle =
      g < 0.35
        ? 'rgba(84, 86, 56, 0.25)'
        : g < 0.7
          ? 'rgba(48, 66, 38, 0.28)'
          : 'rgba(104, 98, 68, 0.18)';
    tCtx.beginPath();
    tCtx.arc(x, y, r, 0, Math.PI * 2);
    tCtx.fill();
  }
  for (let i = 0; i < 18000; i++) {
    const x = tRand() * terrSize;
    const y = tRand() * terrSize;
    const light = tRand();
    tCtx.fillStyle = light > 0.5 ? 'rgba(88, 106, 58, 0.32)' : 'rgba(42, 52, 28, 0.35)';
    tCtx.fillRect(x, y, 2, 3);
    const bv = 95 + Math.floor(light * 80);
    tbCtx.fillStyle = `rgb(${bv},${bv},${bv})`;
    tbCtx.fillRect(x, y, 2, 2);
  }

  const terrainMap = new THREE.CanvasTexture(terrCanvas);
  terrainMap.colorSpace = THREE.SRGBColorSpace;
  terrainMap.wrapS = THREE.RepeatWrapping;
  terrainMap.wrapT = THREE.RepeatWrapping;
  terrainMap.repeat.set(32, 32);
  terrainMap.anisotropy = aniso;

  const terrainBump = new THREE.CanvasTexture(terrBumpCanvas);
  terrainBump.wrapS = THREE.RepeatWrapping;
  terrainBump.wrapT = THREE.RepeatWrapping;
  terrainBump.repeat.set(32, 32);

  // 3. Tire tread bump map
  const tireCanvas = document.createElement('canvas');
  tireCanvas.width = 256;
  tireCanvas.height = 256;
  const trCtx = tireCanvas.getContext('2d')!;
  trCtx.fillStyle = '#333333';
  trCtx.fillRect(0, 0, 256, 256);
  trCtx.fillStyle = '#cccccc';
  for (let y = 0; y < 256; y += 16) {
    trCtx.fillRect(18, y, 50, 9);
    trCtx.fillRect(80, y + 4, 42, 9);
    trCtx.fillRect(134, y + 4, 42, 9);
    trCtx.fillRect(188, y, 50, 9);
  }
  const tireBump = new THREE.CanvasTexture(tireCanvas);
  tireBump.wrapS = THREE.RepeatWrapping;
  tireBump.wrapT = THREE.RepeatWrapping;

  // 4. Racing apex curb texture
  const curbCanvas = document.createElement('canvas');
  curbCanvas.width = 64;
  curbCanvas.height = 128;
  const cCtx = curbCanvas.getContext('2d')!;
  cCtx.fillStyle = '#d13028';
  cCtx.fillRect(0, 0, 64, 64);
  cCtx.fillStyle = '#f1f5f9';
  cCtx.fillRect(0, 64, 64, 64);
  const curbMap = new THREE.CanvasTexture(curbCanvas);
  curbMap.colorSpace = THREE.SRGBColorSpace;
  curbMap.wrapS = THREE.RepeatWrapping;
  curbMap.wrapT = THREE.RepeatWrapping;
  curbMap.anisotropy = aniso;

  // 5. Hard-surface car panel seam bump texture + fine metallic clearcoat flake micro-bump
  const panelCanvas = document.createElement('canvas');
  panelCanvas.width = 512;
  panelCanvas.height = 512;
  const pnCtx = panelCanvas.getContext('2d')!;
  pnCtx.fillStyle = '#a0a0a0';
  pnCtx.fillRect(0, 0, 512, 512);
  pnCtx.strokeStyle = '#181818';
  pnCtx.lineWidth = 4;
  // Door seams, fender shutlines, hood cuts, service hatches
  pnCtx.strokeRect(24, 24, 220, 464);
  pnCtx.strokeRect(268, 24, 220, 464);
  pnCtx.beginPath();
  pnCtx.moveTo(0, 148);
  pnCtx.lineTo(512, 148);
  pnCtx.moveTo(0, 368);
  pnCtx.lineTo(512, 368);
  pnCtx.stroke();
  const carPanelBump = new THREE.CanvasTexture(panelCanvas);
  carPanelBump.wrapS = THREE.RepeatWrapping;
  carPanelBump.wrapT = THREE.RepeatWrapping;
  carPanelBump.repeat.set(0.35, 0.35);

  const flakeCanvas = document.createElement('canvas');
  flakeCanvas.width = 256;
  flakeCanvas.height = 256;
  const flCtx = flakeCanvas.getContext('2d')!;
  flCtx.fillStyle = '#808080';
  flCtx.fillRect(0, 0, 256, 256);
  const fRand = mulberry32(9901);
  for (let i = 0; i < 12000; i++) {
    const v = 108 + Math.floor(fRand() * 44);
    flCtx.fillStyle = `rgb(${v},${v},${v})`;
    flCtx.fillRect(fRand() * 256, fRand() * 256, 1.5, 1.5);
  }
  const carFlakeBump = new THREE.CanvasTexture(flakeCanvas);
  carFlakeBump.wrapS = THREE.RepeatWrapping;
  carFlakeBump.wrapT = THREE.RepeatWrapping;
  carFlakeBump.repeat.set(8, 8);

  // 6. Glowing Neon Highway Billboard Signs (for emissive bloom & wet road reflections!)
  const neonDefs = [
    { text: 'MIDNIGHT', sub: 'APEX EXPRESSWAY', fg: '#00f0ff', bg: '#06131f', border: '#00f0ff' },
    { text: 'DRIFT', sub: 'SECTOR 07 · WET', fg: '#ff2e97', bg: '#1d0514', border: '#ff2e97' },
    { text: 'HORIZON', sub: 'SPEED TRAP ZONE', fg: '#fbbf24', bg: '#1a1104', border: '#f59e0b' },
    { text: 'TURBO', sub: 'NIGHT CIRCUIT', fg: '#a855f7', bg: '#12051f', border: '#c084fc' },
  ];
  const neonSigns = neonDefs.map((def) => {
    const nc = document.createElement('canvas');
    nc.width = 512;
    nc.height = 192;
    const ctx = nc.getContext('2d')!;
    ctx.fillStyle = def.bg;
    ctx.fillRect(0, 0, 512, 192);
    // Scanline texture
    ctx.fillStyle = 'rgba(255,255,255,0.04)';
    for (let y = 0; y < 192; y += 6) ctx.fillRect(0, y, 512, 2);
    // Glowing outer frame
    ctx.strokeStyle = def.border;
    ctx.lineWidth = 10;
    ctx.strokeRect(12, 12, 488, 168);
    // Bold glowing title
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = def.fg;
    ctx.shadowBlur = 24;
    ctx.fillStyle = def.fg;
    ctx.font = 'bold 74px sans-serif';
    ctx.fillText(def.text, 256, 82);
    ctx.shadowBlur = 10;
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 26px sans-serif';
    ctx.fillText(def.sub, 256, 142);

    const tex = new THREE.CanvasTexture(nc);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = aniso;
    return tex;
  });

  // 7. Additive radial neon glow halo sprite (makes neon signs & lamps radiate on both GPU & SwiftShader!)
  const glCanvas = document.createElement('canvas');
  glCanvas.width = 128;
  glCanvas.height = 128;
  const gCtx = glCanvas.getContext('2d')!;
  const gGrad = gCtx.createRadialGradient(64, 64, 2, 64, 64, 62);
  gGrad.addColorStop(0, 'rgba(255,255,255,0.9)');
  gGrad.addColorStop(0.28, 'rgba(255,255,255,0.42)');
  gGrad.addColorStop(0.65, 'rgba(255,255,255,0.08)');
  gGrad.addColorStop(1, 'rgba(255,255,255,0)');
  gCtx.fillStyle = gGrad;
  gCtx.fillRect(0, 0, 128, 128);
  const glowSprite = new THREE.CanvasTexture(glCanvas);

  // 8. Modern architectural glass tower facades with vibrant night window grids
  const buildingMaps: THREE.CanvasTexture[] = [];
  const facadePalettes = [
    { base: '#090f1a', frame: '#162236', lit: '#22d3ee', lit2: '#ffdca8', glass: '#1a2f48' },
    { base: '#0e0b16', frame: '#211936', lit: '#ff2e97', lit2: '#dbeafe', glass: '#281f3d' },
    { base: '#0e1114', frame: '#1e262e', lit: '#fbbf24', lit2: '#93c5fd', glass: '#1e2934' },
  ];
  facadePalettes.forEach((pal, idx) => {
    const bc = document.createElement('canvas');
    bc.width = 256;
    bc.height = 512;
    const ctx = bc.getContext('2d')!;
    const bRand = mulberry32(300 + idx * 71);
    ctx.fillStyle = pal.base;
    ctx.fillRect(0, 0, 256, 512);

    const cols = 8;
    const rows = 20;
    const cw = 256 / cols;
    const rh = 512 / rows;
    for (let r = 0; r < rows; r++) {
      ctx.fillStyle = pal.frame;
      ctx.fillRect(0, r * rh, 256, 4);
      for (let c = 0; c < cols; c++) {
        const pick = bRand();
        const isLit = pick < 0.34;
        ctx.fillStyle = isLit ? (pick < 0.14 ? pal.lit : pal.lit2) : pal.glass;
        ctx.globalAlpha = isLit ? 0.72 + bRand() * 0.25 : 0.35 + bRand() * 0.25;
        ctx.fillRect(c * cw + 3, r * rh + 6, cw - 6, rh - 9);
      }
    }
    ctx.globalAlpha = 1;
    const tex = new THREE.CanvasTexture(bc);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = aniso;
    buildingMaps.push(tex);
  });

  // 9. Soft radial contact shadow beneath vehicles
  const shCanvas = document.createElement('canvas');
  shCanvas.width = 256;
  shCanvas.height = 512;
  const sCtx = shCanvas.getContext('2d')!;
  sCtx.clearRect(0, 0, 256, 512);
  const sGrad = sCtx.createRadialGradient(128, 256, 20, 128, 256, 124);
  sGrad.addColorStop(0, 'rgba(0, 0, 0, 0.92)');
  sGrad.addColorStop(0.55, 'rgba(0, 0, 0, 0.62)');
  sGrad.addColorStop(0.85, 'rgba(0, 0, 0, 0.18)');
  sGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  sCtx.save();
  sCtx.scale(1, 1.9);
  sCtx.translate(0, -120);
  sCtx.fillStyle = sGrad;
  sCtx.fillRect(0, 0, 256, 512);
  sCtx.restore();
  const contactShadow = new THREE.CanvasTexture(shCanvas);

  // 10. Tire smoke / dust soft radial puff
  const smCanvas = document.createElement('canvas');
  smCanvas.width = 128;
  smCanvas.height = 128;
  const smCtx = smCanvas.getContext('2d')!;
  const smGrad = smCtx.createRadialGradient(64, 64, 6, 64, 64, 60);
  smGrad.addColorStop(0, 'rgba(240, 240, 240, 0.65)');
  smGrad.addColorStop(0.45, 'rgba(215, 215, 215, 0.34)');
  smGrad.addColorStop(1, 'rgba(200, 200, 200, 0)');
  smCtx.fillStyle = smGrad;
  smCtx.fillRect(0, 0, 128, 128);
  const smokeSprite = new THREE.CanvasTexture(smCanvas);

  return {
    asphaltMap,
    asphaltBump,
    asphaltRough,
    puddleAlpha,
    terrainMap,
    terrainBump,
    tireBump,
    curbMap,
    carPanelBump,
    carFlakeBump,
    neonSigns,
    glowSprite,
    buildingMaps,
    contactShadow,
    smokeSprite,
    dispose: () => {
      asphaltMap.dispose();
      asphaltBump.dispose();
      asphaltRough.dispose();
      puddleAlpha.dispose();
      terrainMap.dispose();
      terrainBump.dispose();
      tireBump.dispose();
      curbMap.dispose();
      carPanelBump.dispose();
      carFlakeBump.dispose();
      neonSigns.forEach((n) => n.dispose());
      glowSprite.dispose();
      buildingMaps.forEach((m) => m.dispose());
      contactShadow.dispose();
      smokeSprite.dispose();
    },
  };
}

