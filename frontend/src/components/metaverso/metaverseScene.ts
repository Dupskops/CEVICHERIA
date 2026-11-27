/**
 * metaverseScene.ts — Motor 3D del "Metaverso D'Peñas".
 *
 * Construye con Three.js un gemelo digital del salón de la cevichería
 * (Sala principal, Ventanal y Terraza con vista al mar de Talara), con:
 *  - Mesas que se colorean según su estado real (datos de Supabase vía FastAPI).
 *  - Avatar del usuario controlable (WASD / flechas / clic para caminar).
 *  - Visitantes virtuales (NPC) que simulan la presencia multiusuario.
 *  - Exhibidores 3D de platillos y carta digital en la pared.
 *  - Puntos de control para el modo "Capacitación del personal".
 *  - Soporte WebXR (botón "Enter VR") para visores de realidad virtual.
 */

import * as THREE from "three";
import { VRButton } from "three/addons/webxr/VRButton.js";
import type { TableInfo, TableStatus } from "../../types/reservations";

export interface SceneDish {
  name: string;
  price: number;
  emoji: string;
}

export interface Checkpoint {
  id: string;
  label: string;
  x: number;
  z: number;
}

export interface SceneCallbacks {
  onSelectTable: (tableId: string) => void;
  onSelectDish: (index: number) => void;
  onNearby: (label: string | null) => void;
  onCheckpoint: (id: string) => void;
  onZone: (zone: string) => void;
  onPosition: (x: number, z: number, yaw: number) => void;
  onEvent: (msg: string) => void;
}

export const STATUS_COLORS: Record<TableStatus, string> = {
  disponible: "#10b981",
  reservada: "#f59e0b",
  ocupada: "#ef4444",
};

/** Posiciones de las 15 mesas dentro del salón virtual (coincide con data/tables.ts). */
export const TABLE_LAYOUT: Record<string, { x: number; z: number }> = {
  // Terraza (vista al mar)
  "M-01": { x: 14, z: -7 },
  "M-02": { x: 14, z: -3 },
  "M-03": { x: 14, z: 1 },
  "M-12": { x: 14, z: 5.5 },
  // Sala principal
  "M-04": { x: -8, z: -2 },
  "M-05": { x: -3, z: -2 },
  "M-06": { x: 2, z: -2 },
  "M-10": { x: -8, z: 3 },
  "M-11": { x: -3, z: 3 },
  "M-15": { x: 3, z: 3 },
  // Ventanal
  "M-07": { x: -10, z: -7.3 },
  "M-08": { x: -6, z: -7.3 },
  "M-09": { x: -2, z: -7.3 },
  "M-13": { x: 2.5, z: -7.3 },
  "M-14": { x: 7, z: -7.3 },
};

export const CHECKPOINTS: Checkpoint[] = [
  { id: "recepcion", label: "Recepción y caja", x: -9.5, z: 7.5 },
  { id: "carta", label: "Carta digital", x: -12, z: -3 },
  { id: "exhibicion", label: "Exhibición de platillos", x: 5.5, z: 5.3 },
  { id: "ventanal", label: "Zona Ventanal", x: 0.2, z: -5 },
  { id: "terraza", label: "Terraza al mar", x: 11.8, z: -1 },
];

export const WORLD_BOUNDS = { minX: -13.4, maxX: 17.4, minZ: -9.4, maxZ: 9.4 };

const NPC_DEFS = [
  { name: "Mozo Carlos", color: "#0ea5e9", shirt: "#ffffff" },
  { name: "Anfitriona Lucía", color: "#db2777", shirt: "#fde68a" },
  { name: "Cliente María", color: "#7c3aed", shirt: "#c4b5fd" },
  { name: "Cliente José", color: "#ea580c", shirt: "#fed7aa" },
];

const NPC_LINES = [
  "¡El ceviche mixto de hoy está buenazo!",
  "Mesa del ventanal lista para su reserva.",
  "¿Ya vieron la vista al mar desde la terraza?",
  "Les recomiendo la jalea mixta para compartir.",
  "Reserva confirmada, ¡los esperamos!",
  "Pasen, por aquí está la carta digital.",
];

interface Obstacle {
  x: number;
  z: number;
  r: number;
}

interface TableEntry {
  info: TableInfo;
  group: THREE.Group;
  ring: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  label: THREE.Sprite;
  canvas: HTMLCanvasElement;
  texture: THREE.CanvasTexture;
  status: TableStatus;
}

interface Npc {
  name: string;
  group: THREE.Group;
  legs: THREE.Mesh[];
  target: THREE.Vector3;
  wait: number;
  speed: number;
  phase: number;
}

// ------------------------------------------------------------------
// Utilidades de dibujo
// ------------------------------------------------------------------

function makeCanvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function textSprite(text: string, opts: { bg?: string; fg?: string; scale?: number } = {}) {
  const canvas = makeCanvas(512, 128);
  const ctx = canvas.getContext("2d")!;
  let size = 52;
  ctx.font = `bold ${size}px Inter, system-ui, sans-serif`;
  while (ctx.measureText(text).width > 390 && size > 22) {
    size -= 2;
    ctx.font = `bold ${size}px Inter, system-ui, sans-serif`;
  }
  const w = Math.min(500, ctx.measureText(text).width + 60);
  roundRect(ctx, (512 - w) / 2, 14, w, 100, 40);
  ctx.fillStyle = opts.bg ?? "rgba(15,23,42,0.78)";
  ctx.fill();
  ctx.fillStyle = opts.fg ?? "#ffffff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 256, 66);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, depthWrite: false, transparent: true });
  const sprite = new THREE.Sprite(mat);
  const s = opts.scale ?? 1.6;
  sprite.scale.set(s * 4, s, 1);
  return sprite;
}

function drawTableLabel(canvas: HTMLCanvasElement, info: TableInfo, status: TableStatus) {
  const ctx = canvas.getContext("2d")!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  roundRect(ctx, 8, 8, 496, 176, 36);
  ctx.fillStyle = "rgba(255,255,255,0.94)";
  ctx.fill();
  ctx.lineWidth = 10;
  ctx.strokeStyle = STATUS_COLORS[status];
  ctx.stroke();
  ctx.fillStyle = "#0f172a";
  ctx.textAlign = "center";
  ctx.font = "bold 64px Inter, system-ui, sans-serif";
  ctx.fillText(`Mesa ${info.number}`, 256, 82);
  ctx.font = "600 40px Inter, system-ui, sans-serif";
  ctx.fillStyle = STATUS_COLORS[status];
  const label = status === "disponible" ? "Libre" : status === "reservada" ? "Reservada" : "Ocupada";
  ctx.fillText(`● ${label} · ${info.capacity} pers.`, 256, 148);
}

// ------------------------------------------------------------------
// Escena
// ------------------------------------------------------------------

export class MetaverseScene {
  private container: HTMLElement;
  private cb: SceneCallbacks;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private rig = new THREE.Group();
  private clock = new THREE.Clock();
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private floor!: THREE.Mesh;
  private sea!: THREE.Mesh;
  private seaBase!: Float32Array;
  private vrButton: HTMLElement | null = null;
  private resizeObs: ResizeObserver;

  private avatar = new THREE.Group();
  private avatarBody!: THREE.MeshStandardMaterial;
  private avatarLegs: THREE.Mesh[] = [];
  private walkTarget: THREE.Vector3 | null = null;
  private targetMarker!: THREE.Mesh;
  private keys = new Set<string>();
  private yaw = 0; // la cámara queda detrás del avatar, mirando hacia el fondo del local
  private pitch = 0.7;
  private distance = 9;
  private dragging = false;
  private dragMoved = 0;
  private lastPointer = { x: 0, y: 0 };

  private tables = new Map<string, TableEntry>();
  private clickables: THREE.Object3D[] = [];
  private dishes: THREE.Group[] = [];
  private obstacles: Obstacle[] = [];
  private npcs: Npc[] = [];
  private checkpointMeshes = new Map<string, THREE.Mesh>();
  private visitedCheckpoints = new Set<string>();
  private tourActive = false;

  private nearbyLabel: string | null = null;
  private nearbyAction: (() => void) | null = null;
  private zone = "";
  private posTimer = 0;
  private chatTimer = 6;
  private disposed = false;

  constructor(container: HTMLElement, tables: TableInfo[], dishes: SceneDish[], avatarColor: string, cb: SceneCallbacks) {
    this.container = container;
    this.cb = cb;

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.xr.enabled = true;
    this.renderer.domElement.style.display = "block";
    this.renderer.domElement.style.touchAction = "none";
    container.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(55, container.clientWidth / container.clientHeight, 0.1, 500);
    this.rig.add(this.camera);
    this.scene.add(this.rig);

    this.scene.background = new THREE.Color("#bfe9ff");
    this.scene.fog = new THREE.Fog("#bfe9ff", 45, 140);

    this.buildEnvironment();
    this.buildTables(tables);
    this.buildDishes(dishes);
    this.buildCheckpoints();
    this.buildAvatar(avatarColor);
    this.buildNpcs();

    // Botón WebXR (solo se habilita en navegadores/visores compatibles)
    try {
      this.vrButton = VRButton.createButton(this.renderer);
      this.vrButton.style.bottom = "16px";
      this.vrButton.style.left = "auto";
      this.vrButton.style.right = "16px";
      this.vrButton.style.zIndex = "5";
      container.appendChild(this.vrButton);
    } catch {
      this.vrButton = null;
    }

    this.bindInput();
    this.resizeObs = new ResizeObserver(() => this.resize());
    this.resizeObs.observe(container);
    this.renderer.setAnimationLoop(() => this.tick());
  }

  // ----------------------------------------------------------------
  // Construcción del entorno
  // ----------------------------------------------------------------

  private addBox(w: number, h: number, d: number, color: string, x: number, y: number, z: number, opts: { shadow?: boolean; obstacle?: boolean; transparent?: number } = {}) {
    const mat = new THREE.MeshStandardMaterial({
      color,
      roughness: 0.8,
      transparent: opts.transparent !== undefined,
      opacity: opts.transparent ?? 1,
    });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = opts.shadow ?? true;
    mesh.receiveShadow = true;
    this.scene.add(mesh);
    return mesh;
  }

  private buildEnvironment() {
    const hemi = new THREE.HemisphereLight("#ffffff", "#c9b38a", 1.1);
    this.scene.add(hemi);
    const sun = new THREE.DirectionalLight("#fff4dd", 2.2);
    sun.position.set(18, 30, 14);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera;
    sc.left = -30;
    sc.right = 30;
    sc.top = 25;
    sc.bottom = -25;
    this.scene.add(sun);

    // Mar de Talara (animado)
    const seaGeo = new THREE.PlaneGeometry(420, 420, 90, 90);
    seaGeo.rotateX(-Math.PI / 2);
    this.seaBase = Float32Array.from(seaGeo.attributes.position.array as Float32Array);
    this.sea = new THREE.Mesh(
      seaGeo,
      new THREE.MeshStandardMaterial({ color: "#0b8fc7", roughness: 0.35, metalness: 0.1, flatShading: true })
    );
    this.sea.position.y = -0.6;
    this.scene.add(this.sea);

    // Playa (arena)
    const sand = this.addBox(64, 0.6, 44, "#ecd9a8", 2, -0.32, 2, { shadow: false });
    sand.receiveShadow = true;

    // Piso interior (cerámico) — también sirve de superficie para "clic y caminar"
    const floorCanvas = makeCanvas(512, 512);
    const fctx = floorCanvas.getContext("2d")!;
    for (let i = 0; i < 8; i++) {
      for (let j = 0; j < 8; j++) {
        fctx.fillStyle = (i + j) % 2 === 0 ? "#f1f5f9" : "#e2e8f0";
        fctx.fillRect(i * 64, j * 64, 64, 64);
      }
    }
    const floorTex = new THREE.CanvasTexture(floorCanvas);
    floorTex.wrapS = floorTex.wrapT = THREE.RepeatWrapping;
    floorTex.repeat.set(6, 5);
    floorTex.colorSpace = THREE.SRGBColorSpace;
    this.floor = new THREE.Mesh(
      new THREE.PlaneGeometry(24, 20),
      new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.6 })
    );
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.position.set(-2, 0.01, 0);
    this.floor.receiveShadow = true;
    this.floor.userData.walkable = true;
    this.scene.add(this.floor);

    // Terraza (deck de madera)
    const deckCanvas = makeCanvas(256, 256);
    const dctx = deckCanvas.getContext("2d")!;
    for (let i = 0; i < 8; i++) {
      dctx.fillStyle = i % 2 === 0 ? "#b7824f" : "#a87443";
      dctx.fillRect(0, i * 32, 256, 30);
    }
    const deckTex = new THREE.CanvasTexture(deckCanvas);
    deckTex.wrapS = deckTex.wrapT = THREE.RepeatWrapping;
    deckTex.repeat.set(2, 5);
    deckTex.colorSpace = THREE.SRGBColorSpace;
    const deck = new THREE.Mesh(new THREE.PlaneGeometry(8, 20), new THREE.MeshStandardMaterial({ map: deckTex, roughness: 0.9 }));
    deck.rotation.x = -Math.PI / 2;
    deck.position.set(14, 0.02, 0);
    deck.receiveShadow = true;
    deck.userData.walkable = true;
    this.scene.add(deck);

    const wallColor = "#f8fafc";
    // Pared izquierda (cocina / carta digital)
    this.addBox(0.3, 3.2, 20, wallColor, -14, 1.6, 0);
    // Fachada frontal a media altura (permite ver el interior desde la cámara) con puerta
    this.addBox(11.7, 1.1, 0.3, wallColor, -8.15, 0.55, 10);
    this.addBox(7.7, 1.1, 0.3, wallColor, 6.15, 0.55, 10);
    this.addBox(0.3, 3.6, 0.3, "#0e7490", -2, 1.8, 10);
    this.addBox(0.3, 3.6, 0.3, "#0e7490", 2, 1.8, 10);
    // Pared del ventanal (fondo): zócalo + vidrio + viga
    this.addBox(24, 0.9, 0.3, "#0e7490", -2, 0.45, -10);
    this.addBox(24, 1.9, 0.12, "#a5f3fc", -2, 1.85, -10, { transparent: 0.28, shadow: false });
    this.addBox(24, 0.4, 0.3, "#0e7490", -2, 3, -10);
    for (let x = -14; x <= 10; x += 4) this.addBox(0.2, 3.2, 0.32, "#0e7490", x, 1.6, -10);
    // Columnas que separan el salón de la terraza
    for (const z of [-10, -5, 0, 5, 10]) this.addBox(0.4, 3.2, 0.4, "#0e7490", 10, 1.6, z);
    // Baranda de la terraza
    this.addBox(0.12, 1, 20, "#7c4a1e", 18, 0.5, 0);
    this.addBox(8, 1, 0.12, "#7c4a1e", 14, 0.5, -10);
    this.addBox(8, 1, 0.12, "#7c4a1e", 14, 0.5, 10);

    // Recepción / caja
    this.addBox(4.5, 1.1, 1.2, "#0f766e", -10.5, 0.55, 8.6);
    this.addBox(4.7, 0.08, 1.4, "#f1f5f9", -10.5, 1.14, 8.6);
    this.obstacles.push({ x: -11.5, z: 8.6, r: 1.3 }, { x: -9.5, z: 8.6, r: 1.3 });
    const recep = textSprite("Recepción · Caja", { bg: "rgba(15,118,110,0.9)", scale: 1.1 });
    recep.position.set(-10.5, 2.6, 8.6);
    this.scene.add(recep);

    // Letrero de la marca sobre la puerta
    const sign = textSprite("🐟 Cevichería D'Peñas", { bg: "rgba(3,105,161,0.95)", scale: 1.5 });
    sign.position.set(-6.5, 3.4, 11.6);
    this.scene.add(sign);
    this.addBox(0.15, 2.6, 0.15, "#0e7490", -6.5, 1.3, 11.6);

    // Carta digital en la pared izquierda
    this.buildMenuBoard();

    // Palmeras y plantas decorativas
    const palm = (x: number, z: number) => {
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.28, 5, 8), new THREE.MeshStandardMaterial({ color: "#8b5a2b" }));
      trunk.position.set(x, 2.5, z);
      trunk.castShadow = true;
      this.scene.add(trunk);
      for (let i = 0; i < 6; i++) {
        const leaf = new THREE.Mesh(new THREE.ConeGeometry(0.5, 3, 4), new THREE.MeshStandardMaterial({ color: "#15803d" }));
        leaf.position.set(x, 5, z);
        leaf.rotation.z = Math.PI / 2.6;
        leaf.rotation.y = (i / 6) * Math.PI * 2;
        leaf.geometry.translate(0, 1.5, 0);
        leaf.castShadow = true;
        this.scene.add(leaf);
      }
    };
    palm(21, -12);
    palm(23, 6);
    palm(-17, 13);
    palm(8, 14);
    const plant = (x: number, z: number) => {
      const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.28, 0.6, 12), new THREE.MeshStandardMaterial({ color: "#c2410c" }));
      pot.position.set(x, 0.3, z);
      const bush = new THREE.Mesh(new THREE.IcosahedronGeometry(0.55, 1), new THREE.MeshStandardMaterial({ color: "#16a34a", flatShading: true }));
      bush.position.set(x, 0.95, z);
      pot.castShadow = bush.castShadow = true;
      this.scene.add(pot, bush);
      this.obstacles.push({ x, z, r: 0.6 });
    };
    plant(-13.3, -9.3);
    plant(9.3, 9.3);
    plant(-13.3, 4);
    plant(17.3, 9.3);

    // Marcador de destino al hacer clic
    this.targetMarker = new THREE.Mesh(
      new THREE.RingGeometry(0.25, 0.4, 32),
      new THREE.MeshBasicMaterial({ color: "#0284c7", transparent: true, opacity: 0.85, side: THREE.DoubleSide })
    );
    this.targetMarker.rotation.x = -Math.PI / 2;
    this.targetMarker.visible = false;
    this.scene.add(this.targetMarker);
  }

  private buildMenuBoard() {
    const canvas = makeCanvas(1024, 768);
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(0, 0, 1024, 768);
    ctx.fillStyle = "#22d3ee";
    ctx.font = "bold 70px Inter, system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("CARTA DIGITAL", 512, 100);
    ctx.font = "32px Inter, system-ui, sans-serif";
    ctx.fillStyle = "#94a3b8";
    ctx.fillText("Sabor del Pacífico · Talara", 512, 150);
    this.menuCanvas = canvas;
    this.menuTexture = new THREE.CanvasTexture(canvas);
    this.menuTexture.colorSpace = THREE.SRGBColorSpace;
    const board = new THREE.Mesh(new THREE.PlaneGeometry(6, 4.5), new THREE.MeshBasicMaterial({ map: this.menuTexture }));
    board.position.set(-13.82, 2.1, -3);
    board.rotation.y = Math.PI / 2;
    this.scene.add(board);
    const frame = this.addBox(0.1, 4.8, 6.3, "#0891b2", -13.88, 2.1, -3, { shadow: false });
    frame.castShadow = false;
  }

  private menuCanvas!: HTMLCanvasElement;
  private menuTexture!: THREE.CanvasTexture;

  private drawMenu(dishes: SceneDish[]) {
    const ctx = this.menuCanvas.getContext("2d")!;
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(0, 170, 1024, 598);
    ctx.textAlign = "left";
    dishes.slice(0, 9).forEach((d, i) => {
      const y = 230 + i * 60;
      ctx.font = "40px Inter, system-ui, sans-serif";
      ctx.fillStyle = "#f8fafc";
      ctx.fillText(`${d.emoji}  ${d.name}`, 70, y);
      ctx.textAlign = "right";
      ctx.fillStyle = "#facc15";
      ctx.font = "bold 40px Inter, system-ui, sans-serif";
      ctx.fillText(`S/ ${d.price.toFixed(2)}`, 954, y);
      ctx.textAlign = "left";
    });
    this.menuTexture.needsUpdate = true;
  }

  private buildTables(tables: TableInfo[]) {
    const woodTop = new THREE.MeshStandardMaterial({ color: "#d6a76c", roughness: 0.55 });
    const leg = new THREE.MeshStandardMaterial({ color: "#334155", metalness: 0.4, roughness: 0.4 });
    const chairMat = new THREE.MeshStandardMaterial({ color: "#0e7490", roughness: 0.7 });

    for (const info of tables) {
      const pos = TABLE_LAYOUT[info.id] ?? { x: 0, z: 0 };
      const group = new THREE.Group();
      group.position.set(pos.x, 0, pos.z);

      let top: THREE.Mesh;
      let chairs: { x: number; z: number; rot: number }[] = [];
      let radius = 1.3;
      if (info.capacity <= 2) {
        top = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.6, 0.08, 28), woodTop);
        chairs = [
          { x: 0, z: -1, rot: 0 },
          { x: 0, z: 1, rot: Math.PI },
        ];
        radius = 1.25;
      } else if (info.capacity <= 4) {
        top = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.08, 1.4), woodTop);
        chairs = [
          { x: 0, z: -1.15, rot: 0 },
          { x: 0, z: 1.15, rot: Math.PI },
          { x: -1.15, z: 0, rot: Math.PI / 2 },
          { x: 1.15, z: 0, rot: -Math.PI / 2 },
        ];
        radius = 1.55;
      } else {
        top = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.08, 1.3), woodTop);
        chairs = [
          { x: -0.8, z: -1.1, rot: 0 },
          { x: 0.8, z: -1.1, rot: 0 },
          { x: -0.8, z: 1.1, rot: Math.PI },
          { x: 0.8, z: 1.1, rot: Math.PI },
          { x: -1.75, z: 0, rot: Math.PI / 2 },
          { x: 1.75, z: 0, rot: -Math.PI / 2 },
        ];
        radius = 1.9;
      }
      top.position.y = 0.78;
      top.castShadow = top.receiveShadow = true;
      top.userData.tableId = info.id;
      group.add(top);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.12, 0.76, 10), leg);
      pole.position.y = 0.38;
      pole.castShadow = true;
      pole.userData.tableId = info.id;
      group.add(pole);

      for (const c of chairs) {
        const chair = new THREE.Group();
        const seat = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.06, 0.5), chairMat);
        seat.position.y = 0.46;
        const back = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.55, 0.06), chairMat);
        back.position.set(0, 0.74, -0.22);
        const cl = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.46, 6), leg);
        cl.position.y = 0.23;
        seat.castShadow = back.castShadow = true;
        chair.add(seat, back, cl);
        chair.position.set(c.x, 0, c.z);
        chair.rotation.y = c.rot;
        chair.traverse((o) => (o.userData.tableId = info.id));
        group.add(chair);
      }

      // Anillo de estado en el piso
      const ringMat = new THREE.MeshBasicMaterial({ color: STATUS_COLORS.disponible, transparent: true, opacity: 0.55, side: THREE.DoubleSide });
      const ring = new THREE.Mesh(new THREE.RingGeometry(radius - 0.12, radius + 0.05, 48), ringMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.04;
      group.add(ring);

      // Etiqueta flotante
      const canvas = makeCanvas(512, 192);
      drawTableLabel(canvas, info, "disponible");
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthWrite: false, transparent: true }));
      label.scale.set(2.2, 0.82, 1);
      label.position.y = 2.25;
      label.userData.tableId = info.id;
      group.add(label);

      this.scene.add(group);
      this.clickables.push(top, pole, label, ...group.children.filter((o) => o instanceof THREE.Group));
      this.obstacles.push({ x: pos.x, z: pos.z, r: radius - 0.25 });
      this.tables.set(info.id, { info, group, ring, ringMat, label, canvas, texture, status: "disponible" });
    }
  }

  private buildDishes(dishes: SceneDish[]) {
    this.drawMenu(dishes);
    const shown = dishes.slice(0, 5);
    // Exhibidores en la zona frontal derecha (la puerta queda libre)
    shown.forEach((d, i) => {
      const g = new THREE.Group();
      const x = 1.6 + i * 1.95;
      g.position.set(x, 0, 7.2);
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.55, 1, 20), new THREE.MeshStandardMaterial({ color: "#e0f2fe", roughness: 0.3 }));
      base.position.y = 0.5;
      base.castShadow = true;
      const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.3, 0.06, 24), new THREE.MeshStandardMaterial({ color: "#ffffff" }));
      plate.position.y = 1.1;
      const glow = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.025, 8, 40), new THREE.MeshBasicMaterial({ color: "#22d3ee" }));
      glow.rotation.x = Math.PI / 2;
      glow.position.y = 1.12;
      const emoji = textSprite(d.emoji, { bg: "rgba(0,0,0,0)", scale: 0.9 });
      emoji.scale.set(2.2, 0.55, 1);
      emoji.position.y = 1.5;
      const name = textSprite(`${d.name} · S/ ${d.price.toFixed(0)}`, { bg: "rgba(8,145,178,0.88)", scale: 0.42 });
      name.position.y = 2.15;
      g.add(base, plate, glow, emoji, name);
      g.traverse((o) => (o.userData.dishIndex = i));
      g.userData.spin = emoji;
      this.scene.add(g);
      this.dishes.push(g);
      this.clickables.push(base, plate, emoji, name);
      this.obstacles.push({ x, z: 7.2, r: 0.7 });
    });
  }

  private buildCheckpoints() {
    for (const cp of CHECKPOINTS) {
      const ring = new THREE.Mesh(
        new THREE.CylinderGeometry(1.1, 1.1, 2.4, 32, 1, true),
        new THREE.MeshBasicMaterial({ color: "#a855f7", transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false })
      );
      ring.position.set(cp.x, 1.2, cp.z);
      ring.visible = false;
      const tag = textSprite(`🎯 ${cp.label}`, { bg: "rgba(126,34,206,0.9)", scale: 0.75 });
      tag.position.y = 1.9;
      ring.add(tag);
      this.scene.add(ring);
      this.checkpointMeshes.set(cp.id, ring);
    }
  }

  private makeHumanoid(color: string, shirt: string) {
    const g = new THREE.Group();
    const bodyMat = new THREE.MeshStandardMaterial({ color: shirt, roughness: 0.6 });
    const accent = new THREE.MeshStandardMaterial({ color, roughness: 0.5 });
    const skin = new THREE.MeshStandardMaterial({ color: "#e0ac69", roughness: 0.7 });
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.32, 0.6, 6, 12), bodyMat);
    body.position.y = 1.05;
    const apron = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.05), accent);
    apron.position.set(0, 0.95, 0.31);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.26, 18, 14), skin);
    head.position.y = 1.72;
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.27, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2), accent);
    cap.position.y = 1.76;
    const eyeMat = new THREE.MeshBasicMaterial({ color: "#0f172a" });
    const eyeL = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 8), eyeMat);
    eyeL.position.set(-0.09, 1.74, 0.23);
    const eyeR = eyeL.clone();
    eyeR.position.x = 0.09;
    const legs: THREE.Mesh[] = [];
    for (const lx of [-0.13, 0.13]) {
      const l = new THREE.Mesh(new THREE.CapsuleGeometry(0.09, 0.4, 4, 8), new THREE.MeshStandardMaterial({ color: "#1e293b" }));
      l.position.set(lx, 0.38, 0);
      l.geometry.translate(0, -0.15, 0);
      l.position.y = 0.55;
      legs.push(l);
      g.add(l);
    }
    g.add(body, apron, head, cap, eyeL, eyeR);
    g.traverse((o) => {
      if (o instanceof THREE.Mesh) o.castShadow = true;
    });
    return { group: g, legs, bodyMat: accent };
  }

  private buildAvatar(color: string) {
    const { group, legs, bodyMat } = this.makeHumanoid(color, "#ffffff");
    this.avatar = group;
    this.avatarLegs = legs;
    this.avatarBody = bodyMat;
    const tag = textSprite("Tú", { bg: "rgba(2,132,199,0.95)", scale: 0.55 });
    tag.position.y = 2.35;
    this.avatar.add(tag);
    this.avatar.position.set(0, 0, 8.2);
    this.avatar.rotation.y = Math.PI;
    this.scene.add(this.avatar);
  }

  private buildNpcs() {
    NPC_DEFS.forEach((def, i) => {
      const { group, legs } = this.makeHumanoid(def.color, def.shirt);
      const tag = textSprite(def.name, { bg: "rgba(15,23,42,0.75)", scale: 0.45 });
      tag.position.y = 2.3;
      group.add(tag);
      const start = this.randomWalkable();
      group.position.copy(start);
      this.scene.add(group);
      this.npcs.push({ name: def.name, group, legs, target: this.randomWalkable(), wait: i * 1.5, speed: 1.2 + Math.random() * 0.5, phase: Math.random() * 10 });
    });
  }

  private randomWalkable(): THREE.Vector3 {
    for (let i = 0; i < 40; i++) {
      const x = THREE.MathUtils.randFloat(WORLD_BOUNDS.minX + 1, WORLD_BOUNDS.maxX - 1);
      const z = THREE.MathUtils.randFloat(WORLD_BOUNDS.minZ + 1, WORLD_BOUNDS.maxZ - 1);
      if (!this.obstacles.some((o) => Math.hypot(o.x - x, o.z - z) < o.r + 0.6)) return new THREE.Vector3(x, 0, z);
    }
    return new THREE.Vector3(0, 0, 6);
  }

  // ----------------------------------------------------------------
  // API pública
  // ----------------------------------------------------------------

  setTableStatuses(statuses: Record<string, TableStatus>) {
    for (const [id, entry] of this.tables) {
      const status = statuses[id] ?? "disponible";
      if (status === entry.status) continue;
      entry.status = status;
      entry.ringMat.color.set(STATUS_COLORS[status]);
      drawTableLabel(entry.canvas, entry.info, status);
      entry.texture.needsUpdate = true;
    }
  }

  setDishes(dishes: SceneDish[]) {
    this.drawMenu(dishes);
  }

  setAvatarColor(color: string) {
    this.avatarBody.color.set(color);
  }

  setTour(active: boolean) {
    this.tourActive = active;
    this.visitedCheckpoints.clear();
    for (const m of this.checkpointMeshes.values()) {
      m.visible = active;
      (m.material as THREE.MeshBasicMaterial).color.set("#a855f7");
    }
  }

  /** Teletransporta el avatar a una mesa (usado desde el minimapa). */
  teleportToTable(tableId: string) {
    const p = TABLE_LAYOUT[tableId];
    if (!p) return;
    const t = this.tables.get(tableId);
    const offset = t && t.info.capacity > 4 ? 2.6 : 2.1;
    this.avatar.position.set(p.x, 0, Math.min(p.z + offset, WORLD_BOUNDS.maxZ));
    this.walkTarget = null;
    this.yaw = 0;
  }

  dispose() {
    this.disposed = true;
    this.renderer.setAnimationLoop(null);
    this.resizeObs.disconnect();
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    const el = this.renderer.domElement;
    el.removeEventListener("pointerdown", this.onPointerDown);
    el.removeEventListener("pointermove", this.onPointerMove);
    el.removeEventListener("pointerup", this.onPointerUp);
    el.removeEventListener("wheel", this.onWheel);
    this.scene.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.Sprite) {
        o.geometry?.dispose();
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        mats.forEach((m) => {
          (m as THREE.MeshBasicMaterial).map?.dispose();
          m.dispose();
        });
      }
    });
    this.renderer.dispose();
    el.remove();
    this.vrButton?.remove();
  }

  // ----------------------------------------------------------------
  // Entrada (teclado, mouse, táctil)
  // ----------------------------------------------------------------

  private bindInput() {
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    const el = this.renderer.domElement;
    el.addEventListener("pointerdown", this.onPointerDown);
    el.addEventListener("pointermove", this.onPointerMove);
    el.addEventListener("pointerup", this.onPointerUp);
    el.addEventListener("wheel", this.onWheel, { passive: false });
  }

  private isTyping(e: KeyboardEvent) {
    const t = e.target as HTMLElement | null;
    return !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
  }

  private onKeyDown = (e: KeyboardEvent) => {
    if (this.isTyping(e)) return;
    const k = e.key.toLowerCase();
    if (["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright", "shift", "q", "e"].includes(k)) {
      if (k.startsWith("arrow")) e.preventDefault();
      if (k === "e" && !e.repeat) {
        this.nearbyAction?.();
        return;
      }
      this.keys.add(k);
      this.walkTarget = null;
      this.targetMarker.visible = false;
    }
  };

  private onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.key.toLowerCase());
  };

  private onPointerDown = (e: PointerEvent) => {
    this.dragging = true;
    this.dragMoved = 0;
    this.lastPointer = { x: e.clientX, y: e.clientY };
    this.renderer.domElement.setPointerCapture(e.pointerId);
  };

  private onPointerMove = (e: PointerEvent) => {
    if (this.dragging) {
      const dx = e.clientX - this.lastPointer.x;
      const dy = e.clientY - this.lastPointer.y;
      this.dragMoved += Math.abs(dx) + Math.abs(dy);
      this.yaw -= dx * 0.006;
      this.pitch = THREE.MathUtils.clamp(this.pitch + dy * 0.004, 0.12, 1.35);
      this.lastPointer = { x: e.clientX, y: e.clientY };
      return;
    }
    // Hover: cursor de mano sobre objetos interactivos
    const hit = this.pick(e);
    this.renderer.domElement.style.cursor = hit && (hit.userData.tableId || hit.userData.dishIndex !== undefined) ? "pointer" : "grab";
  };

  private onPointerUp = (e: PointerEvent) => {
    this.dragging = false;
    if (this.dragMoved > 6) return;
    const hit = this.pick(e);
    if (!hit) return;
    if (hit.userData.tableId) {
      this.cb.onSelectTable(hit.userData.tableId);
      return;
    }
    if (hit.userData.dishIndex !== undefined) {
      this.cb.onSelectDish(hit.userData.dishIndex);
      return;
    }
    if (hit.userData.walkable && this.lastHitPoint) {
      this.walkTarget = this.lastHitPoint.clone().setY(0);
      this.targetMarker.position.set(this.walkTarget.x, 0.05, this.walkTarget.z);
      this.targetMarker.visible = true;
    }
  };

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    this.distance = THREE.MathUtils.clamp(this.distance + e.deltaY * 0.01, 3.5, 22);
  };

  private lastHitPoint: THREE.Vector3 | null = null;

  private pick(e: PointerEvent): THREE.Object3D | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects([...this.clickables, this.floor, ...this.scene.children.filter((c) => c.userData.walkable)], true);
    if (!hits.length) return null;
    let obj: THREE.Object3D | null = hits[0].object;
    this.lastHitPoint = hits[0].point;
    while (obj && obj.userData.tableId === undefined && obj.userData.dishIndex === undefined && !obj.userData.walkable) obj = obj.parent;
    return obj;
  }

  // ----------------------------------------------------------------
  // Bucle principal
  // ----------------------------------------------------------------

  private resize() {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (!w || !h) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  private collide(x: number, z: number): { x: number; z: number } {
    x = THREE.MathUtils.clamp(x, WORLD_BOUNDS.minX, WORLD_BOUNDS.maxX);
    z = THREE.MathUtils.clamp(z, WORLD_BOUNDS.minZ, WORLD_BOUNDS.maxZ);
    for (const o of this.obstacles) {
      const dx = x - o.x;
      const dz = z - o.z;
      const d = Math.hypot(dx, dz);
      const min = o.r + 0.35;
      if (d < min && d > 0.0001) {
        x = o.x + (dx / d) * min;
        z = o.z + (dz / d) * min;
      }
    }
    return { x, z };
  }

  private animateLegs(legs: THREE.Mesh[], t: number, moving: boolean) {
    const swing = moving ? Math.sin(t * 10) * 0.6 : 0;
    legs[0].rotation.x = swing;
    legs[1].rotation.x = -swing;
  }

  private tick() {
    if (this.disposed) return;
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const t = this.clock.elapsedTime;

    // --- Movimiento del avatar ---
    const move = new THREE.Vector3();
    const fwd = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    if (this.keys.has("w") || this.keys.has("arrowup")) move.add(fwd);
    if (this.keys.has("s") || this.keys.has("arrowdown")) move.sub(fwd);
    if (this.keys.has("d") || this.keys.has("arrowright")) move.add(right);
    if (this.keys.has("a") || this.keys.has("arrowleft")) move.sub(right);
    if (this.keys.has("q")) this.yaw += dt * 1.8;

    if (move.lengthSq() === 0 && this.walkTarget) {
      const toTarget = this.walkTarget.clone().sub(this.avatar.position).setY(0);
      if (toTarget.length() < 0.25) {
        this.walkTarget = null;
        this.targetMarker.visible = false;
      } else move.copy(toTarget);
    }

    const moving = move.lengthSq() > 0;
    if (moving) {
      move.normalize();
      const speed = this.keys.has("shift") ? 6 : 3.4;
      const next = this.collide(this.avatar.position.x + move.x * speed * dt, this.avatar.position.z + move.z * speed * dt);
      this.avatar.position.x = next.x;
      this.avatar.position.z = next.z;
      const targetRot = Math.atan2(move.x, move.z);
      let diff = targetRot - this.avatar.rotation.y;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      this.avatar.rotation.y += diff * Math.min(1, dt * 12);
    }
    this.animateLegs(this.avatarLegs, t, moving);
    this.avatar.position.y = moving ? Math.abs(Math.sin(t * 10)) * 0.05 : 0;
    if (this.targetMarker.visible) this.targetMarker.scale.setScalar(1 + Math.sin(t * 6) * 0.15);

    // --- Cámara en tercera persona (o rig en VR) ---
    if (this.renderer.xr.isPresenting) {
      this.rig.position.set(this.avatar.position.x, 0, this.avatar.position.z);
    } else {
      this.rig.position.set(0, 0, 0);
      const target = this.avatar.position.clone().add(new THREE.Vector3(0, 1.4, 0));
      const camPos = new THREE.Vector3(
        target.x + Math.sin(this.yaw) * Math.cos(this.pitch) * this.distance,
        target.y + Math.sin(this.pitch) * this.distance,
        target.z + Math.cos(this.yaw) * Math.cos(this.pitch) * this.distance
      );
      this.camera.position.lerp(camPos, Math.min(1, dt * 8));
      this.camera.lookAt(target);
    }

    // --- Mar animado ---
    const pos = this.sea.geometry.attributes.position as THREE.BufferAttribute;
    const arr = pos.array as Float32Array;
    for (let i = 0; i < arr.length; i += 3) {
      const x = this.seaBase[i];
      const z = this.seaBase[i + 2];
      arr[i + 1] = Math.sin(x * 0.12 + t * 1.2) * 0.25 + Math.cos(z * 0.1 + t) * 0.2;
    }
    pos.needsUpdate = true;

    // --- Exhibidores de platillos ---
    for (const g of this.dishes) {
      const spin = g.userData.spin as THREE.Sprite;
      spin.position.y = 1.5 + Math.sin(t * 2 + g.position.x) * 0.08;
    }

    // --- Pulso de anillos de estado ---
    for (const entry of this.tables.values()) {
      entry.ringMat.opacity = 0.45 + Math.sin(t * 3 + entry.info.number) * 0.2;
    }

    // --- Visitantes virtuales ---
    for (const npc of this.npcs) {
      if (npc.wait > 0) {
        npc.wait -= dt;
        this.animateLegs(npc.legs, t, false);
        continue;
      }
      const dir = npc.target.clone().sub(npc.group.position).setY(0);
      if (dir.length() < 0.3) {
        npc.wait = 2 + Math.random() * 4;
        npc.target = this.randomWalkable();
        continue;
      }
      dir.normalize();
      const next = this.collide(npc.group.position.x + dir.x * npc.speed * dt, npc.group.position.z + dir.z * npc.speed * dt);
      if (Math.hypot(next.x - npc.group.position.x, next.z - npc.group.position.z) < npc.speed * dt * 0.2) {
        npc.target = this.randomWalkable(); // atascado: nuevo destino
      }
      npc.group.position.x = next.x;
      npc.group.position.z = next.z;
      npc.group.rotation.y = Math.atan2(dir.x, dir.z);
      this.animateLegs(npc.legs, t + npc.phase, true);
    }
    this.chatTimer -= dt;
    if (this.chatTimer <= 0) {
      this.chatTimer = 9 + Math.random() * 8;
      const npc = this.npcs[Math.floor(Math.random() * this.npcs.length)];
      this.cb.onEvent(`💬 ${npc.name}: “${NPC_LINES[Math.floor(Math.random() * NPC_LINES.length)]}”`);
    }

    // --- Proximidad, zonas y puntos de control ---
    const ax = this.avatar.position.x;
    const az = this.avatar.position.z;
    let nearLabel: string | null = null;
    let nearAction: (() => void) | null = null;
    let best = Infinity;
    for (const [id, entry] of this.tables) {
      const d = Math.hypot(entry.group.position.x - ax, entry.group.position.z - az);
      if (d < 2.9 && d < best) {
        best = d;
        nearLabel = `Mesa ${entry.info.number}`;
        nearAction = () => this.cb.onSelectTable(id);
      }
    }
    this.dishes.forEach((g, i) => {
      const d = Math.hypot(g.position.x - ax, g.position.z - az);
      if (d < 2 && d < best) {
        best = d;
        nearLabel = "Platillo en exhibición";
        nearAction = () => this.cb.onSelectDish(i);
      }
    });
    this.nearbyAction = nearAction;
    if (nearLabel !== this.nearbyLabel) {
      this.nearbyLabel = nearLabel;
      this.cb.onNearby(nearLabel);
    }

    const zone = ax > 10 ? "Terraza" : az < -5 ? "Ventanal" : ax < -9 && az > 5 ? "Recepción" : "Sala principal";
    if (zone !== this.zone) {
      this.zone = zone;
      this.cb.onZone(zone);
    }

    if (this.tourActive) {
      for (const cp of CHECKPOINTS) {
        const mesh = this.checkpointMeshes.get(cp.id)!;
        mesh.rotation.y += dt;
        if (!this.visitedCheckpoints.has(cp.id) && Math.hypot(cp.x - ax, cp.z - az) < 1.4) {
          this.visitedCheckpoints.add(cp.id);
          (mesh.material as THREE.MeshBasicMaterial).color.set("#22c55e");
          this.cb.onCheckpoint(cp.id);
        }
      }
    }

    this.posTimer -= dt;
    if (this.posTimer <= 0) {
      this.posTimer = 0.15;
      this.cb.onPosition(ax, az, this.avatar.rotation.y);
    }

    this.renderer.render(this.scene, this.camera);
  }
}
