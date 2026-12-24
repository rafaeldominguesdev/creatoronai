import { keys } from "./keys.js";
import * as THREE from "three";
import type { TransformControls } from "three/examples/jsm/controls/TransformControls.js";
import type { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { centerVerts, faceRings, topology, type Topology } from "../topology.js";
import type { ToolResult } from "./viewer.js";
import { icon } from "./icons.js";
import { createEditTools } from "./edit-tools.js";
import { softWeights } from "../meshedit.js";
import { shown, stored, unitTag } from "./settings.js";
import { showSource } from "./modifiers-panel.js";

// Modo de edição da janela: vértices, arestas e faces da peça, com os mesmos números do get_mesh.
// Tudo que muda a malha passa pelo edit_mesh, a mesma ferramenta da IA.

export type EditKind = "vert" | "edge" | "face";

export interface MenuItem {
  label?: string;
  key?: string;
  icon?: string;
  run?: () => void;
  enabled?: () => boolean;
  sep?: true;
}

export interface EditCtx {
  world: THREE.Scene;
  content: THREE.Group;
  camera: THREE.PerspectiveCamera;
  dom: HTMLCanvasElement;
  gizmo: TransformControls;
  orbit: OrbitControls;
  run(tool: string, args: Record<string, unknown>): Promise<ToolResult | null>;
  toast(text: string, err?: boolean): void;
  tool(): string;
  setTool(t: "translate"): void;
  xray(): boolean;
  changed(): void;
  seam(name: string, edges: [number, number][], mode: "add" | "remove"): Promise<void>;
  redraw(): void;
}

const ACCENT = new THREE.Color("#ff5b1f");
const accentListeners = new Set<() => void>();
// Segue a cor de destaque escolhida nos Ajustes.
export function setEditAccent(hex: string) {
  ACCENT.set(hex);
  for (const f of accentListeners) f();
}
// Cinza médio: aparece tanto sobre peça clara quanto sobre o fundo escuro.
const LINE = new THREE.Color("#77777e");
const POINT = new THREE.Color("#66666d");
const ekey = (a: number, b: number) => (a < b ? `${a}_${b}` : `${b}_${a}`);
const unkey = (k: string) => k.split("_").map(Number) as [number, number];

// Puxa o desenho um pouco na direção da câmera, pra linhas e pontos não brigarem com a superfície.
function overlayMat<T extends THREE.Material>(m: T): T {
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace("#include <project_vertex>", "#include <project_vertex>\n  gl_Position = projectionMatrix * vec4(mvPosition.xyz * 0.996, 1.0);");
  };
  return m;
}

export function createEditMode(ctx: EditCtx) {
  const { world, content, camera, dom } = ctx;
  let active = false;
  let name = "";
  let kind: EditKind = "face";
  let topo: Topology | null = null;
  let restore: (() => void) | null = null; // volta a mostrar o resultado dos modificadores
  let rawTri: number[] = []; // triângulo da geometria -> triângulo da topologia
  let rawOf: number[][] = []; // vértice soldado -> vértices da geometria
  let wpos: Float32Array = new Float32Array(); // posições soldadas (mexidas durante a prévia)
  const sel = { verts: new Set<number>(), edges: new Set<string>(), faces: new Set<number>() };

  // Desenho por cima da peça
  const overlay = new THREE.Group();
  overlay.matrixAutoUpdate = false;
  overlay.visible = false;
  world.add(overlay);
  const pointMat = overlayMat(new THREE.PointsMaterial({ size: 6, sizeAttenuation: false, vertexColors: true }));
  const dotMat = overlayMat(new THREE.PointsMaterial({ size: 5, sizeAttenuation: false, vertexColors: true }));
  const lineMat = overlayMat(new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9 }));
  const fillMat = overlayMat(new THREE.MeshBasicMaterial({ color: ACCENT, transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide }));
  const points = new THREE.Points(new THREE.BufferGeometry(), pointMat);
  const dots = new THREE.Points(new THREE.BufferGeometry(), dotMat);
  const lines = new THREE.LineSegments(new THREE.BufferGeometry(), lineMat);
  const fillMesh = new THREE.Mesh(new THREE.BufferGeometry(), fillMat);
  accentListeners.add(() => {
    fillMat.color.copy(ACCENT);
    recolor();
  });
  fillMesh.renderOrder = 10;
  lines.renderOrder = 11;
  points.renderOrder = 12;
  dots.renderOrder = 12;
  overlay.add(fillMesh, lines, points, dots);
  for (const o of [points, dots, lines, fillMesh]) o.frustumCulled = false;

  function mesh(): THREE.Mesh | null {
    const o = name ? content.getObjectByName(name) : null;
    return o instanceof THREE.Mesh && !(o instanceof THREE.SkinnedMesh) ? o : null;
  }

  const vpos = (v: number, out = new THREE.Vector3()) => out.set(wpos[v * 3], wpos[v * 3 + 1], wpos[v * 3 + 2]);
  function faceCenter(f: number, out = new THREE.Vector3()) {
    out.set(0, 0, 0);
    const l = centerVerts(topo!, f);
    const p = new THREE.Vector3();
    for (const v of l) out.add(vpos(v, p));
    return out.divideScalar(l.length);
  }
  function faceEdges(f: number): [number, number][] {
    return faceRings(topo!, f).flatMap((l) => l.map((v, i) => [v, l[(i + 1) % l.length]] as [number, number]));
  }

  // Lê a malha exibida e monta a topologia; o mesmo cálculo que o app faz no get_mesh.
  function rebuild(m: THREE.Mesh) {
    const geo = m.geometry as THREE.BufferGeometry;
    topo = topology(geo, m.userData.polys);
    wpos = new Float32Array(topo.pos);
    rawOf = Array.from({ length: topo.pos.length / 3 }, () => [] as number[]);
    topo.map.forEach((w, raw) => rawOf[w].push(raw));
    // Mesma regra da solda: triângulo que vira ponto ou linha não entra na topologia.
    rawTri = [];
    const n = (geo.index ? geo.index.count : geo.getAttribute("position").count) / 3;
    let k = 0;
    for (let t = 0; t < n; t++) {
      const id = (i: number) => topo!.map[geo.index ? geo.index.getX(t * 3 + i) : t * 3 + i];
      const a = id(0);
      const b = id(1);
      const c = id(2);
      rawTri.push(a !== b && b !== c && a !== c ? k++ : -1);
    }
    const nv = topo.pos.length / 3;
    const nf = topo.faces.length;
    const known = new Set(topo.edges.map(([a, b]) => ekey(a, b)));
    for (const v of [...sel.verts]) if (v >= nv) sel.verts.delete(v);
    for (const f of [...sel.faces]) if (f >= nf) sel.faces.delete(f);
    for (const e of [...sel.edges]) if (!known.has(e)) sel.edges.delete(e);
    points.geometry.dispose();
    points.geometry = new THREE.BufferGeometry();
    points.geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(nv * 3), 3));
    points.geometry.setAttribute("color", new THREE.BufferAttribute(new Float32Array(nv * 3), 3));
    dots.geometry.dispose();
    dots.geometry = new THREE.BufferGeometry();
    dots.geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(nf * 3), 3));
    dots.geometry.setAttribute("color", new THREE.BufferAttribute(new Float32Array(nf * 3), 3));
    lines.geometry.dispose();
    lines.geometry = new THREE.BufferGeometry();
    lines.geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(topo.edges.length * 6), 3));
    lines.geometry.setAttribute("color", new THREE.BufferAttribute(new Float32Array(topo.edges.length * 6), 3));
    updatePositions();
    recolor();
  }

  function updatePositions() {
    if (!topo) return;
    (points.geometry.getAttribute("position") as THREE.BufferAttribute).copyArray(wpos).needsUpdate = true;
    const lp = lines.geometry.getAttribute("position") as THREE.BufferAttribute;
    topo.edges.forEach(([a, b], i) => {
      for (let c = 0; c < 3; c++) {
        lp.array[i * 6 + c] = wpos[a * 3 + c];
        lp.array[i * 6 + 3 + c] = wpos[b * 3 + c];
      }
    });
    lp.needsUpdate = true;
    const dp = dots.geometry.getAttribute("position") as THREE.BufferAttribute;
    const c = new THREE.Vector3();
    for (let f = 0; f < topo.faces.length; f++) faceCenter(f, c).toArray(dp.array, f * 3);
    dp.needsUpdate = true;
    rebuildFill();
  }

  // Faces com preenchimento: as escolhidas no modo face, ou as que têm todos os vértices escolhidos.
  function filledFaces(): number[] {
    if (!topo) return [];
    if (kind === "face") return [...sel.faces];
    const vs = selectedVerts();
    if (!vs.size) return [];
    return topo.loops.map((_, f) => (faceRings(topo!, f).every((l) => l.every((v) => vs.has(v))) ? f : -1)).filter((f) => f >= 0);
  }

  function rebuildFill() {
    if (!topo) return;
    const out: number[] = [];
    for (const f of filledFaces()) for (const t of topo.faces[f]) for (let i = 0; i < 3; i++) {
      const v = topo.tris[t * 3 + i];
      out.push(wpos[v * 3], wpos[v * 3 + 1], wpos[v * 3 + 2]);
    }
    fillMesh.geometry.dispose();
    fillMesh.geometry = new THREE.BufferGeometry();
    fillMesh.geometry.setAttribute("position", new THREE.Float32BufferAttribute(out, 3));
  }

  function recolor() {
    if (!topo) return;
    const vs = selectedVerts();
    const pc = points.geometry.getAttribute("color") as THREE.BufferAttribute;
    for (let v = 0; v < topo.pos.length / 3; v++) (vs.has(v) ? ACCENT : POINT).toArray(pc.array, v * 3);
    pc.needsUpdate = true;
    const lc = lines.geometry.getAttribute("color") as THREE.BufferAttribute;
    const fe = kind === "face" ? new Set([...sel.faces].flatMap((f) => faceEdges(f).map(([a, b]) => ekey(a, b)))) : null;
    topo.edges.forEach(([a, b], i) => {
      const on = kind === "edge" ? sel.edges.has(ekey(a, b)) : kind === "face" ? fe!.has(ekey(a, b)) : vs.has(a) && vs.has(b);
      const c = on ? ACCENT : LINE;
      c.toArray(lc.array, i * 6);
      c.toArray(lc.array, i * 6 + 3);
    });
    lc.needsUpdate = true;
    const dc = dots.geometry.getAttribute("color") as THREE.BufferAttribute;
    for (let f = 0; f < topo.faces.length; f++) (sel.faces.has(f) ? ACCENT : POINT).toArray(dc.array, f * 3);
    dc.needsUpdate = true;
    points.visible = kind === "vert";
    dots.visible = kind === "face";
    rebuildFill();
  }

  // Vértices tocados pela seleção, em qualquer modo.
  function selectedVerts(): Set<number> {
    const out = new Set<number>();
    if (!topo) return out;
    if (kind === "vert") for (const v of sel.verts) out.add(v);
    else if (kind === "edge") for (const e of sel.edges) for (const v of unkey(e)) out.add(v);
    else for (const f of sel.faces) for (const v of faceRings(topo, f).flat()) out.add(v);
    return out;
  }

  function clearSel() {
    sel.verts.clear();
    sel.edges.clear();
    sel.faces.clear();
  }

  function setFromFaces(fs: Iterable<number>) {
    clearSel();
    for (const f of fs) {
      if (kind === "face") sel.faces.add(f);
      else if (kind === "vert") for (const v of faceRings(topo!, f).flat()) sel.verts.add(v);
      else for (const [a, b] of faceEdges(f)) sel.edges.add(ekey(a, b));
    }
  }

  // fallback: se nenhuma face/aresta fica inteira, cai pro modo vértice pra não perder a seleção.
  function setFromVerts(vs: Set<number>, fallback: boolean) {
    clearSel();
    if (kind === "vert") {
      for (const v of vs) sel.verts.add(v);
    } else if (kind === "edge") {
      for (const [a, b] of topo!.edges) if (vs.has(a) && vs.has(b)) sel.edges.add(ekey(a, b));
    } else {
      topo!.loops.forEach((_, f) => faceRings(topo!, f).every((l) => l.every((v) => vs.has(v))) && sel.faces.add(f));
    }
    if (fallback && vs.size && !sel.verts.size && !sel.edges.size && !sel.faces.size) {
      kind = "vert";
      for (const v of vs) sel.verts.add(v);
    }
  }

  function setKind(k: EditKind) {
    if (!topo || k === kind) return;
    if (kind === "face" && k === "edge") {
      const fs = [...sel.faces];
      kind = k;
      setFromFaces(fs);
    } else {
      const vs = selectedVerts();
      kind = k;
      setFromVerts(vs, false);
    }
    selectionChanged();
  }

  function selectionChanged() {
    recolor();
    renderChrome();
    ctx.changed();
  }

  function renderChrome() {
    document.querySelectorAll<HTMLElement>("[data-emode]").forEach((b) => b.setAttribute("aria-checked", String(active && b.dataset.emode === kind)));
    const counter = document.getElementById("e-count");
    if (counter) counter.textContent = countText();
  }

  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  function countText() {
    const nv = selectedVerts().size;
    if (!nv) return "Nada selecionado";
    if (kind === "face") return `${plural(sel.faces.size, "face", "faces")}, ${plural(nv, "vértice", "vértices")}`;
    if (kind === "edge") return `${plural(sel.edges.size, "aresta", "arestas")}, ${plural(nv, "vértice", "vértices")}`;
    return plural(nv, "vértice", "vértices");
  }

  // Projeção na tela (coordenadas de clientX/clientY).
  const tmp = new THREE.Vector3();
  function screen(p: THREE.Vector3, rect: DOMRect, m: THREE.Mesh) {
    tmp.copy(p).applyMatrix4(m.matrixWorld).project(camera);
    return { x: rect.left + ((tmp.x + 1) / 2) * rect.width, y: rect.top + ((1 - tmp.y) / 2) * rect.height, front: tmp.z < 1 && tmp.z > -1 };
  }

  function segDist(px: number, py: number, a: { x: number; y: number }, b: { x: number; y: number }) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l2 = dx * dx + dy * dy;
    const t = l2 ? Math.min(Math.max(((px - a.x) * dx + (py - a.y) * dy) / l2, 0), 1) : 0;
    return Math.hypot(px - (a.x + t * dx), py - (a.y + t * dy));
  }

  const ray = new THREE.Raycaster();
  function hitFace(x: number, y: number, m: THREE.Mesh): number {
    const r = dom.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1), camera);
    const hit = ray.intersectObject(m, false)[0];
    if (!hit || hit.faceIndex == null) return -1;
    const t = rawTri[hit.faceIndex];
    return t >= 0 ? topo!.triFace[t] : -1;
  }

  const RADIUS = 12;
  // O que está embaixo do mouse no modo pedido: número do vértice/face ou chave da aresta.
  function pick(x: number, y: number, as: EditKind = kind): number | string | null {
    const m = mesh();
    if (!m || !topo) return null;
    const rect = dom.getBoundingClientRect();
    const f = hitFace(x, y, m);
    const p = new THREE.Vector3();
    if (as === "face") return f >= 0 ? f : null;
    if (as === "vert") {
      const cands = f >= 0 ? faceRings(topo, f).flat() : Array.from({ length: topo.pos.length / 3 }, (_, i) => i);
      let best: number | null = null;
      let bestD = f >= 0 ? Infinity : RADIUS;
      for (const v of cands) {
        const s = screen(vpos(v, p), rect, m);
        const d = Math.hypot(s.x - x, s.y - y);
        if (s.front && d < bestD) [best, bestD] = [v, d];
      }
      return best;
    }
    const cands = f >= 0 ? faceEdges(f) : topo.edges;
    let best: string | null = null;
    let bestD = f >= 0 ? Infinity : RADIUS;
    for (const [a, b] of cands) {
      const sa = screen(vpos(a, p), rect, m);
      const sb = screen(vpos(b, p), rect, m);
      const d = segDist(x, y, sa, sb);
      if (sa.front && sb.front && d < bestD) [best, bestD] = [ekey(a, b), d];
    }
    return best;
  }

  // Dois cliques ou Option+clique: a linha de arestas inteira (no modo face, a volta de faces).
  function loopAt(x: number, y: number) {
    tools.more(kind === "face" ? "face_loop" : "loop", x, y);
  }

  function clickAt(x: number, y: number, shift: boolean, alt = false) {
    if (alt) return loopAt(x, y);
    const hit = pick(x, y);
    if (hit === null) {
      if (!shift) clearSel();
    } else {
      const set: Set<number | string> = kind === "vert" ? sel.verts : kind === "edge" ? sel.edges : sel.faces;
      if (shift) set.has(hit) ? set.delete(hit) : set.add(hit);
      else {
        clearSel();
        set.add(hit);
      }
    }
    selectionChanged();
  }

  function selectAll() {
    if (!topo) return;
    const total = kind === "vert" ? topo.pos.length / 3 : kind === "edge" ? topo.edges.length : topo.faces.length;
    const cur = kind === "vert" ? sel.verts.size : kind === "edge" ? sel.edges.size : sel.faces.size;
    clearSel();
    if (cur < total) {
      if (kind === "vert") for (let v = 0; v < total; v++) sel.verts.add(v);
      else if (kind === "edge") for (const [a, b] of topo.edges) sel.edges.add(ekey(a, b));
      else for (let f = 0; f < total; f++) sel.faces.add(f);
    }
    selectionChanged();
  }

  function enter(target: THREE.Object3D | null): boolean {
    if (target instanceof THREE.SkinnedMesh) {
      ctx.toast("Solte do osso pra editar a malha");
      return false;
    }
    if (!(target instanceof THREE.Mesh)) {
      ctx.toast("Selecione uma peça pra editar a malha");
      return false;
    }
    active = true;
    name = target.name;
    clearSel();
    restore = showSource(target);
    rebuild(target);
    overlay.visible = true;
    document.getElementById("vp-mode")!.hidden = false;
    document.getElementById("edit-modes")!.hidden = false;
    document.getElementById("tool-edit")?.setAttribute("aria-pressed", "true");
    renderChrome();
    return true;
  }

  function exit() {
    if (!active) return;
    if (ownsGizmo()) ctx.gizmo.detach();
    active = false;
    tools.exit();
    restore?.();
    restore = null;
    ctx.orbit.mouseButtons.LEFT = THREE.MOUSE.ROTATE;
    name = "";
    topo = null;
    clearSel();
    overlay.visible = false;
    document.getElementById("vp-mode")!.hidden = true;
    document.getElementById("edit-modes")!.hidden = true;
    document.getElementById("tool-edit")?.setAttribute("aria-pressed", "false");
  }

  // A cena chegou de novo (depois de qualquer mudança): refaz a topologia da peça.
  function sceneChanged() {
    if (!active) return;
    const m = mesh();
    if (!m) {
      const o = content.getObjectByName(name);
      exit();
      ctx.toast(o instanceof THREE.SkinnedMesh ? "Solte do osso pra editar a malha" : "A peça em edição sumiu da cena");
      return;
    }
    sceneSeq++;
    restore = showSource(m);
    const before = topo ? topo.pos.length / 3 : -1;
    rebuild(m);
    // Outra fonte (a IA, desfazer) mudou a contagem: os números antigos não valem mais.
    if (before !== topo!.pos.length / 3 && !busy && pendingSel === undefined) clearSel();
    if (pendingSel !== undefined) {
      const p = pendingSel;
      pendingSel = undefined;
      applySel(p);
    }
    recolor();
    renderChrome();
  }

  // Todo quadro: o desenho segue a peça e enxerga através dela no arame e no raio-X.
  function frame() {
    if (!active) return;
    const m = mesh();
    if (!m) return;
    m.updateWorldMatrix(true, false);
    overlay.matrix.copy(m.matrixWorld);
    const see = ctx.xray();
    for (const mat of [pointMat, dotMat, lineMat, fillMat]) mat.depthTest = !see;
    tools.frame();
  }

  // Gizmo: preso num ponto vazio no centro da seleção, virado como a peça.
  const pivot = new THREE.Object3D();
  world.add(pivot);
  let drag: { start: THREE.Matrix4; meshW: THREE.Matrix4; meshInv: THREE.Matrix4; orig: Float32Array; raw: Float32Array; verts: number[]; weights: Map<number, number>; center: THREE.Vector3 } | null = null;
  const ownsGizmo = () => ctx.gizmo.object === pivot;

  function localCenter(vs: Iterable<number>) {
    const c = new THREE.Vector3();
    const p = new THREE.Vector3();
    let n = 0;
    for (const v of vs) {
      c.add(vpos(v, p));
      n++;
    }
    return n ? c.divideScalar(n) : c;
  }

  function syncGizmo() {
    // Com a ferramenta Selecionar, arrastar o botão esquerdo desenha o retângulo em vez de girar a câmera.
    ctx.orbit.mouseButtons.LEFT = active && ctx.tool() === "select" ? null : THREE.MOUSE.ROTATE;
    if (drag) return;
    const m = mesh();
    const vs = selectedVerts();
    if (!active || !m || !vs.size || ctx.tool() === "select") {
      if (active || ownsGizmo()) ctx.gizmo.detach();
      return;
    }
    m.updateWorldMatrix(true, false);
    pivot.position.copy(localCenter(vs).applyMatrix4(m.matrixWorld));
    m.getWorldQuaternion(pivot.quaternion);
    pivot.scale.set(1, 1, 1);
    pivot.updateMatrixWorld(true);
    ctx.gizmo.attach(pivot);
  }

  // Transformação do arrasto no espaço da peça: L = peça⁻¹ · (pivô agora · pivô antes⁻¹) · peça.
  function dragLocal(): THREE.Matrix4 {
    pivot.updateMatrixWorld(true);
    const d = pivot.matrixWorld.clone().multiply(drag!.start.clone().invert());
    return drag!.meshInv.clone().multiply(d).multiply(drag!.meshW);
  }

  function applyPositions(fn: (v: number, p: THREE.Vector3) => void) {
    const m = mesh();
    if (!m || !drag) return;
    // Arrasta uma cópia: a malha original é reaproveitada na próxima cena.
    if (!m.geometry.userData.draft) {
      m.geometry = m.geometry.clone();
      m.geometry.userData = { ...m.geometry.userData, draft: true };
    }
    const attr = m.geometry.getAttribute("position") as THREE.BufferAttribute;
    const p = new THREE.Vector3();
    for (const v of drag.verts) {
      p.set(drag.orig[v * 3], drag.orig[v * 3 + 1], drag.orig[v * 3 + 2]);
      fn(v, p);
      p.toArray(wpos, v * 3);
      for (const r of rawOf[v]) attr.setXYZ(r, p.x, p.y, p.z);
    }
    attr.needsUpdate = true;
    m.geometry.computeVertexNormals();
    m.geometry.computeBoundingSphere();
    m.geometry.computeBoundingBox();
    updatePositions();
  }

  function dragStart() {
    const m = mesh();
    if (!m) return;
    m.updateWorldMatrix(true, false);
    pivot.updateMatrixWorld(true);
    const vs = selectedVerts();
    const weights = softWeights(wpos, vs, tools.softRadius);
    drag = {
      start: pivot.matrixWorld.clone(),
      meshW: m.matrixWorld.clone(),
      meshInv: m.matrixWorld.clone().invert(),
      orig: wpos.slice(),
      raw: (m.geometry.getAttribute("position").array as Float32Array).slice(),
      verts: [...weights.keys()],
      weights,
      center: localCenter(vs),
    };
  }

  function dragMove() {
    if (!drag) return;
    const l = dragLocal();
    const q = new THREE.Vector3();
    applyPositions((v, p) => p.lerp(q.copy(p).applyMatrix4(l), drag!.weights.get(v)!));
  }

  const r4 = (n: number) => Math.round(n * 1e4) / 1e4;
  async function dragEnd() {
    if (!drag) return;
    const l = dragLocal();
    const pos = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const scl = new THREE.Vector3();
    l.decompose(pos, q, scl);
    const mode = ctx.gizmo.mode;
    const c = drag.center;
    let args: Record<string, unknown> | null = null;
    if (mode === "translate") {
      const off = c.clone().applyMatrix4(l).sub(c);
      if (off.lengthSq() > 1e-12) args = { op: "move", offset: off.toArray().map(r4) };
    } else if (mode === "rotate") {
      const e = new THREE.Euler().setFromQuaternion(q, "XYZ");
      const deg = [e.x, e.y, e.z].map((a) => r4(THREE.MathUtils.radToDeg(a)));
      if (deg.some((a) => Math.abs(a) > 1e-3)) args = { op: "rotate", rotation: deg };
    } else {
      const f = scl.toArray().map(r4);
      if (f.some((a) => Math.abs(a - 1) > 1e-4)) args = { op: "scale", factor: f };
    }
    if (args && tools.softRadius) args.falloff = tools.softRadius;
    await commitDrag(args);
  }

  async function commitDrag(args: Record<string, unknown> | null) {
    if (!drag) return;
    const undo = drag;
    drag = null;
    const ok = args ? await runEdit({ ...selArgs(), ...args }) : false;
    if (!ok) {
      // Nada mudou ou deu erro: volta a malha exibida pro que era.
      const m = mesh();
      if (m) {
        const attr = m.geometry.getAttribute("position") as THREE.BufferAttribute;
        (attr.array as Float32Array).set(undo.raw);
        attr.needsUpdate = true;
        m.geometry.computeVertexNormals();
        wpos = undo.orig;
        updatePositions();
      }
      syncGizmo();
    }
  }

  // Toda edição passa por aqui. A resposta diz o que fica selecionado ("Selecionado depois: faces [..]"),
  // e a cena nova pode chegar antes ou depois dela: aplica quando as duas coisas chegaram.
  let sceneSeq = 0;
  let busy = 0;
  let pendingSel: { faces?: number[]; verts?: number[] } | null | undefined;
  async function runEdit(args: Record<string, unknown>): Promise<boolean> {
    busy++;
    const seq = sceneSeq;
    const res = await ctx.run("edit_mesh", { name, ...args });
    busy--;
    if (!res) return false;
    const m = /Selecionado depois: (faces|vértices) \[([^\]]*)\]/.exec(res.content[0]?.text ?? "");
    const nums = m ? m[2].split(",").map((x) => x.trim()).filter((x) => /^\d+$/.test(x)).map(Number) : [];
    const parsed = m ? (m[1] === "faces" ? { faces: nums } : { verts: nums }) : null;
    if (sceneSeq !== seq) applySel(parsed);
    else pendingSel = parsed;
    return true;
  }

  function applySel(p: { faces?: number[]; verts?: number[] } | null) {
    if (!active || !topo) return;
    if (!p) clearSel();
    else if (p.faces) setFromFaces(p.faces.filter((f) => f < topo!.faces.length));
    else setFromVerts(new Set(p.verts!.filter((v) => v < topo!.pos.length / 3)), true);
    selectionChanged();
  }

  function selArgs(): Record<string, unknown> {
    if (kind === "vert") return { vertices: [...sel.verts] };
    if (kind === "edge") return { edges: [...sel.edges].map(unkey) };
    return { faces: [...sel.faces] };
  }

  // Seleção por retângulo. Sem raio-X, só pega o que aparece (o que não está escondido atrás da própria peça).
  const boxEl = document.getElementById("boxsel")!;
  function pointerDown(e: PointerEvent) {
    if (!active || e.button !== 0 || ctx.tool() !== "select" || ctx.gizmo.axis) return;
    const x0 = e.clientX;
    const y0 = e.clientY;
    const host = dom.getBoundingClientRect();
    let moved = false;
    const move = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
      moved = true;
      boxEl.hidden = false;
      Object.assign(boxEl.style, {
        left: `${Math.min(x0, ev.clientX) - host.left}px`,
        top: `${Math.min(y0, ev.clientY) - host.top}px`,
        width: `${Math.abs(ev.clientX - x0)}px`,
        height: `${Math.abs(ev.clientY - y0)}px`,
      });
    };
    const up = (ev: PointerEvent) => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      boxEl.hidden = true;
      if (moved) boxSelect(Math.min(x0, ev.clientX), Math.min(y0, ev.clientY), Math.max(x0, ev.clientX), Math.max(y0, ev.clientY), ev.shiftKey);
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
  }

  function boxSelect(x0: number, y0: number, x1: number, y1: number, add: boolean) {
    const m = mesh();
    if (!m || !topo) return;
    m.updateWorldMatrix(true, false);
    const rect = dom.getBoundingClientRect();
    const inside = (p: THREE.Vector3) => {
      const s = screen(p, rect, m);
      return s.front && s.x >= x0 && s.x <= x1 && s.y >= y0 && s.y <= y1;
    };
    const tris = topo.tris.length / 3;
    const probe = new THREE.Raycaster();
    const visible = (p: THREE.Vector3, count: number) => {
      // Malha grande demais pra testar um raio por ponto: pega tudo, como no raio-X.
      if (ctx.xray() || count * tris > 2e7) return true;
      const w = p.clone().applyMatrix4(m.matrixWorld);
      const dir = w.clone().sub(camera.position);
      const dist = dir.length();
      probe.set(camera.position, dir.normalize());
      const hit = probe.intersectObject(m, false)[0];
      return !hit || hit.distance > dist * 0.995 - 1e-4;
    };
    if (!add) clearSel();
    const p = new THREE.Vector3();
    if (kind === "face") {
      const cands = topo.faces.map((_, f) => f).filter((f) => inside(faceCenter(f, p)));
      for (const f of cands) if (visible(faceCenter(f, p), cands.length)) sel.faces.add(f);
    } else {
      const nv = topo.pos.length / 3;
      const cands = Array.from({ length: nv }, (_, v) => v).filter((v) => inside(vpos(v, p)));
      const vs = new Set(cands.filter((v) => visible(vpos(v, p), cands.length)));
      if (kind === "vert") for (const v of vs) sel.verts.add(v);
      else for (const [a, b] of topo.edges) if (vs.has(a) && vs.has(b)) sel.edges.add(ekey(a, b));
    }
    selectionChanged();
  }

  // Operações: os mesmos parâmetros do edit_mesh, com os valores do painel (comprimentos sempre em metros).
  const params = { distance: 0.1, amount: 0.25, width: 0.05, cuts: 1, keep: "+" };
  const hasSel = () => active && selectedVerts().size > 0;

  async function op(name: string, extra: Record<string, unknown> = {}): Promise<boolean> {
    if (!active) return false;
    if (!hasSel()) {
      ctx.toast("Selecione vértices, arestas ou faces antes");
      return false;
    }
    return runEdit({ ...selArgs(), op: name, ...extra });
  }

  const ops = {
    // Como o E do Blender: a tampa fica selecionada e o gizmo de mover já vem pronto.
    extrude: async () => {
      if (await op("extrude", { distance: params.distance })) ctx.setTool("translate");
    },
    inset: () => op("inset", { amount: params.amount }),
    bevel: () => op("bevel", { width: params.width }),
    subdivide: () => op("subdivide"),
    delete: () => op("delete"),
    merge: () => op("merge"),
    fill: () => op("fill"),
    flip: () => op("flip"),
    mirror: (axis: "x" | "y" | "z") => (active ? runEdit({ op: "mirror", axis, keep: params.keep }) : Promise.resolve(false)),
    // Corte em loop na aresta escolhida ou na que está embaixo do mouse.
    loopCut: (x?: number, y?: number) => {
      let edge: [number, number] | null = kind === "edge" && sel.edges.size ? unkey([...sel.edges][0]) : null;
      if (!edge && x !== undefined && y !== undefined) {
        const k = pick(x, y, "edge");
        if (typeof k === "string") edge = unkey(k);
      }
      if (!edge) {
        ctx.toast("Aponte o mouse pra uma aresta, ou selecione uma, pro corte em loop");
        return Promise.resolve(false);
      }
      return runEdit({ op: "loop_cut", edges: [edge], cuts: params.cuts });
    },
  };

  const tools = createEditTools({
    dom,
    camera,
    world,
    mesh,
    topo: () => topo,
    selection: () => ({ vertices: kind === "vert" ? [...sel.verts] : [], edges: kind === "edge" ? [...sel.edges].map(unkey) : [], faces: kind === "face" ? [...sel.faces] : [] }),
    setSelection(s) {
      clearSel();
      if (s.edges && kind === "edge") for (const [a, b] of s.edges) sel.edges.add(ekey(a, b));
      else if (s.faces) setFromFaces(s.faces);
      else setFromVerts(new Set([...(s.vertices ?? []), ...(s.edges ?? []).flat()]), true);
      selectionChanged();
    },
    pickEdge: (x, y) => {
      const k = pick(x, y, "edge");
      return typeof k === "string" ? unkey(k) : null;
    },
    center: () => {
      const vs = selectedVerts();
      return vs.size ? localCenter(vs) : null;
    },
    run: (args) => runEdit(args),
    preview(moves) {
      if (!drag) dragStart();
      if (!drag) return;
      drag.verts = [...moves.keys()];
      applyPositions((v, p) => p.copy(moves.get(v)!));
    },
    commit: (args) => commitDrag(args && { ...selArgs(), ...args }),
    refresh: () => ctx.redraw(),
    toast: (t, e) => ctx.toast(t, e),
    translating: () => ctx.tool() === "translate",
  });

  function menuItems(leave: () => void): MenuItem[] {
    const edgeSel = () => kind === "edge" && sel.edges.size > 0;
    return [
      { label: "Extrudar", key: "E", icon: "extrudeUp", run: () => void ops.extrude(), enabled: hasSel },
      { label: "Inserir face", key: "I", icon: "inset", run: () => void ops.inset(), enabled: hasSel },
      { label: "Chanfrar", key: "⌃B", icon: "bevel", run: () => void ops.bevel(), enabled: hasSel },
      { label: "Corte em loop na aresta", key: "⌃R", icon: "loopCut", run: () => void ops.loopCut(), enabled: edgeSel },
      { label: "Subdividir seleção", icon: "subdivide", run: () => void ops.subdivide(), enabled: hasSel },
      { sep: true },
      { label: "Juntar vértices", key: "M", icon: "merge", run: () => void ops.merge(), enabled: hasSel },
      { label: "Preencher", key: "F", icon: "fill", run: () => void ops.fill(), enabled: hasSel },
      { label: "Virar faces", key: "⇧N", icon: "flip", run: () => void ops.flip(), enabled: hasSel },
      { label: "Apagar", key: "X", icon: "trash", run: () => void ops.delete(), enabled: hasSel },
      { sep: true },
      { label: "Espelhar em X", icon: "mirror", run: () => void ops.mirror("x") },
      { label: "Espelhar em Y", icon: "mirror", run: () => void ops.mirror("y") },
      { label: "Espelhar em Z", icon: "mirror", run: () => void ops.mirror("z") },
      { sep: true },
      ...tools.menu(),
      { sep: true },
      { label: "Selecionar tudo ou nada", key: "A", run: () => selectAll() },
      { label: "Sair do modo de edição", key: "Tab", icon: "editMode", run: leave },
    ];
  }

  // Aba Malha das propriedades no modo de edição.
  function panelHtml(): string {
    if (!topo) return "";
    const nf = topo.faces.length;
    const nv = topo.pos.length / 3;
    const modes: [EditKind, string, string][] = [["vert", "Vértice", "vertMode"], ["edge", "Aresta", "edgeMode"], ["face", "Face", "faceMode"]];
    const field = (id: string, label: string, value: number, step: number, min: number, max = "") =>
      `<label><span>${label}</span><input type="number" id="${id}" value="${value}" step="${step}" min="${min}" ${max ? `max="${max}"` : ""}></label>`;
    const lenField = (id: string, key: string, label: string, value: number, step: number, min: number) =>
      field(id, label + unitTag(key), shown(key, value), shown(key, step), shown(key, min));
    const opRow = (fieldHtml: string, id: string, ic: string, label: string, k: string) =>
      `<div class="op"><div class="fields">${fieldHtml}</div><button class="btn" id="${id}">${icon(ic, 14)}${label}<kbd>${keys(k)}</kbd></button></div>`;
    const btn = (id: string, ic: string, label: string, k = "", cls = "") => `<button class="btn ${cls}" id="${id}">${icon(ic, 14)}${label}${k ? `<kbd>${keys(k)}</kbd>` : ""}</button>`;
    return (
      `<div data-ptab="mesh"><div class="sec"><div class="sec-title">Modo de edição</div>` +
      `<div class="emodes" role="radiogroup" aria-label="Selecionar por">${modes
        .map(([k, l, ic]) => `<button role="radio" data-emode="${k}" aria-checked="${k === kind}">${icon(ic, 14)}${l}</button>`)
        .join("")}</div>` +
      `<div class="stat-line"><span id="e-count">${countText()}</span><b>${nv.toLocaleString("pt-BR")} vértices · ${nf.toLocaleString("pt-BR")} faces</b></div>` +
      (restore ? `<p class="note">Esta é a malha original. Ao sair, os modificadores aparecem de novo.</p>` : "") +
      `</div><div class="sec"><div class="sec-title">Operações</div>` +
      opRow(lenField("e-distance", "edit.distance", "Distância", params.distance, 0.01, -100), "e-extrude", "extrudeUp", "Extrudar", "E") +
      opRow(field("e-amount", "Quanto encolhe (0 a 1)", params.amount, 0.05, 0.01, "0.99"), "e-inset", "inset", "Inserir", "I") +
      opRow(lenField("e-width", "edit.width", "Largura", params.width, 0.01, 0), "e-bevel", "bevel", "Chanfrar", "⌃B") +
      opRow(field("e-cuts", "Cortes", params.cuts, 1, 1, "32"), "e-loopcut", "loopCut", "Corte em loop", "⌃R") +
      `<div class="ebtns">${btn("e-subdivide", "subdivide", "Subdividir")}${btn("e-merge", "merge", "Juntar", "M")}${btn("e-fill", "fill", "Preencher", "F")}${btn("e-flip", "flip", "Virar", "⇧N")}${btn("e-delete", "trash", "Apagar", "X", "danger")}</div>` +
      `</div>${tools.html()}<div class="sec"><div class="sec-title">Costuras</div><div class="ebtns">${btn("e-seam", "cut", "Marcar costura")}${btn("e-unseam", "x", "Tirar costura")}</div>` +
      `<p class="note">Escolha arestas: a peça é cortada nelas pra abrir no plano e receber imagem. Ficam em laranja; o desenho aberto está na aba Material.</p>` +
      `</div><div class="sec"><div class="sec-title">Espelhar</div>` +
      `<div class="op"><div class="fields"><label>Fica o lado<select id="e-keep"><option value="+" ${params.keep === "+" ? "selected" : ""}>positivo (+)</option><option value="-" ${params.keep === "-" ? "selected" : ""}>negativo (−)</option></select></label></div>` +
      `<div class="ebtns mirror">${btn("e-mx", "mirror", "X")}${btn("e-my", "mirror", "Y")}${btn("e-mz", "mirror", "Z")}</div></div>` +
      `<p class="note">Tab ou Esc sai. 1, 2 e 3 trocam vértice, aresta e face; A seleciona tudo; dois cliques numa aresta pegam a linha inteira. Corte em loop precisa de uma aresta selecionada (ou use ⌃R com o mouse em cima dela).</p>` +
      `</div></div>`
    );
  }

  function wirePanel(root: HTMLElement) {
    tools.wire(root);
    root.querySelectorAll<HTMLButtonElement>(".emodes [data-emode]").forEach((b) => b.addEventListener("click", () => setKind(b.dataset.emode as EditKind)));
    const num = (id: string, key: "distance" | "amount" | "width" | "cuts", lo: number, hi: number, int = false) => {
      const el = root.querySelector<HTMLInputElement>(`#${id}`);
      el?.addEventListener("change", () => {
        let v = el.value.trim() ? stored(`edit.${key}`, Number(el.value.replace(",", "."))) : NaN;
        if (!Number.isFinite(v)) v = params[key];
        v = Math.min(Math.max(int ? Math.round(v) : v, lo), hi);
        params[key] = v;
        el.value = String(shown(`edit.${key}`, v));
      });
    };
    num("e-distance", "distance", -100, 100);
    num("e-amount", "amount", 0.01, 0.99);
    num("e-width", "width", 0.001, 100);
    num("e-cuts", "cuts", 1, 32, true);
    const keep = root.querySelector<HTMLSelectElement>("#e-keep");
    keep?.addEventListener("change", () => (params.keep = keep.value));
    const on = (id: string, fn: () => unknown) => root.querySelector(`#${id}`)?.addEventListener("click", () => void fn());
    on("e-extrude", ops.extrude);
    on("e-inset", ops.inset);
    on("e-bevel", ops.bevel);
    on("e-loopcut", () => ops.loopCut());
    on("e-subdivide", ops.subdivide);
    on("e-merge", ops.merge);
    on("e-fill", ops.fill);
    on("e-flip", ops.flip);
    on("e-delete", ops.delete);
    on("e-seam", () => ctx.seam(name, [...sel.edges].map(unkey), "add"));
    on("e-unseam", () => ctx.seam(name, [...sel.edges].map(unkey), "remove"));
    on("e-mx", () => ops.mirror("x"));
    on("e-my", () => ops.mirror("y"));
    on("e-mz", () => ops.mirror("z"));
  }

  dom.ownerDocument.querySelectorAll<HTMLButtonElement>("[data-emode]").forEach((b) => b.addEventListener("click", () => setKind(b.dataset.emode as EditKind)));

  return {
    get active() {
      return active;
    },
    get name() {
      return name;
    },
    get kind() {
      return kind;
    },
    enter,
    exit,
    ops,
    menuItems,
    panelHtml,
    wirePanel,
    ownsGizmo,
    syncGizmo,
    dragStart,
    dragMove,
    dragEnd,
    setKind,
    sceneChanged,
    frame,
    clickAt,
    loopAt,
    key: (e: KeyboardEvent) => tools.key(e),
    pointerDown,
    boxSelect,
    selectAll,
    countText,
    // Usado pelos testes: estado e posição de cada coisa na tela, pra clicar como uma pessoa.
    debug: {
      pivot,
      state: () => ({ active, name, kind, verts: [...sel.verts], edges: [...sel.edges].map(unkey), faces: [...sel.faces], count: countText() }),
      screenOf(what: EditKind, id: number | [number, number]): [number, number] | null {
        const m = mesh();
        if (!m || !topo) return null;
        const p = new THREE.Vector3();
        if (what === "face") faceCenter(id as number, p);
        else if (what === "vert") vpos(id as number, p);
        else {
          const [a, b] = id as [number, number];
          vpos(a, p).add(vpos(b, new THREE.Vector3())).multiplyScalar(0.5);
        }
        const s = screen(p, dom.getBoundingClientRect(), m);
        return [s.x, s.y];
      },
    },
  };
}
