import { redraw } from "./idle.js";
import * as THREE from "three";
import type { TransformControls } from "three/addons/controls/TransformControls.js";
import { anchors, buildCurve, type CurveSpec } from "../curve.js";
import { boxUV } from "../meshops.js";
import { icon } from "./icons.js";
import { shown, stored, unitTag } from "./settings.js";

// Pontos da curva na janela: arrastar muda a forma ao vivo, e soltar grava com update_shape. E o painel da fila que segue a curva.

type P3 = [number, number, number];
interface Ctx {
  host: HTMLElement;
  world: THREE.Object3D;
  content: THREE.Object3D;
  camera: THREE.PerspectiveCamera;
  gizmo: TransformControls;
  run(tool: string, args: Record<string, unknown>): Promise<{ content: { text?: string }[] } | null>;
  toast(text: string, err?: boolean): void;
  select(name: string | null): void;
  // Contorno, setas e painel de novo, sem mudar a seleção.
  refresh(): void;
  translating(): boolean;
}

const r4 = (n: number) => Math.round(n * 1e4) / 1e4 || 0;
export const curveOf = (o: THREE.Object3D | null): CurveSpec | null => (o instanceof THREE.Mesh && o.userData.spec?.type === "curve" ? o.userData.spec : null);
const isRow = (o: THREE.Object3D | null) => Boolean(o?.userData.along);

export function createCurveEdit(ctx: Ctx) {
  const layer = document.createElement("div");
  layer.className = "curve-dots";
  ctx.host.append(layer);
  const handle = new THREE.Object3D();
  ctx.world.add(handle);
  const arms = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: "#ff8a5c", depthTest: false, transparent: true, opacity: 0.7 }));
  arms.frustumCulled = false;
  arms.renderOrder = 10;
  arms.visible = false;
  ctx.world.add(arms);

  let name: string | null = null;
  // Medidas vivas: durante o arrasto andam na frente das gravadas.
  let live: CurveSpec | null = null;
  let picked: number | null = null;
  let dots: HTMLElement[] = [];
  let dragging = false;
  let frameKey = "";

  const mesh = () => {
    const o = name ? ctx.content.getObjectByName(name) : null;
    return o instanceof THREE.Mesh ? o : null;
  };
  const isArm = (s: CurveSpec, i: number) => s.mode === "bezier" && i % 3 !== 0;
  const copy = (s: CurveSpec): CurveSpec => ({ ...s, points: s.points.map((p) => [...p] as P3), ...(s.taper ? { taper: [...s.taper] } : {}) });

  // Chamado a cada seleção ou cena nova.
  function sync(o: THREE.Object3D | null, allowed: boolean) {
    const spec = allowed && !(o instanceof THREE.SkinnedMesh) ? curveOf(o) : null;
    if (dragging && o && o.name === name) return;
    if (o?.name !== name) picked = null;
    name = spec ? o!.name : null;
    live = spec ? copy(spec) : null;
    if (live && picked !== null && picked >= live.points.length) picked = null;
    draw();
  }

  function draw() {
    const n = live?.points.length ?? 0;
    if (dots.length !== n) {
      layer.innerHTML = Array.from({ length: n }, (_, i) => `<button class="curve-dot" data-dot="${i}" tabindex="-1"></button>`).join("");
      dots = [...layer.children] as HTMLElement[];
    }
    dots.forEach((d, i) => {
      d.classList.toggle("on", i === picked);
      d.classList.toggle("arm", isArm(live!, i));
      const label = isArm(live!, i) ? "Alça: arraste pra mudar a curvatura" : `Ponto ${anchors(live!).indexOf(i) + 1}`;
      d.title = label;
      d.setAttribute("aria-label", label);
    });
    arms.visible = Boolean(live && live.mode === "bezier");
    frameKey = "";
    place();
  }

  function worldPoint(i: number): THREE.Vector3 {
    return new THREE.Vector3(...live!.points[i]).applyMatrix4(mesh()!.matrixWorld);
  }

  // Põe as bolinhas no lugar da tela; só refaz a conta quando algo mudou.
  function place() {
    const m = mesh();
    if (!live || !m) return;
    const [w, h] = [layer.clientWidth, layer.clientHeight];
    const key = [w, h, ...ctx.camera.matrixWorld.elements, ...ctx.camera.projectionMatrix.elements, ...m.matrixWorld.elements].join() + JSON.stringify(live.points);
    if (key === frameKey) return;
    frameKey = key;
    const line: number[] = [];
    dots.forEach((d, i) => {
      const p = worldPoint(i);
      if (isArm(live!, i)) {
        const home = i % 3 === 1 ? i - 1 : (i + 1) % live!.points.length;
        line.push(...p.toArray(), ...worldPoint(home).toArray());
      }
      const front = p.clone().applyMatrix4(ctx.camera.matrixWorldInverse).z < 0;
      d.hidden = !front;
      p.project(ctx.camera);
      d.style.transform = `translate(${((p.x + 1) / 2) * w}px, ${((1 - p.y) / 2) * h}px) translate(-50%, -50%)`;
    });
    if (live.mode === "bezier") {
      arms.geometry.dispose();
      arms.geometry = new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(line, 3));
    }
  }

  // Mostra a forma nova na hora, sem gravar.
  function preview() {
    const m = mesh();
    if (!m || !live) return;
    try {
      let geo = buildCurve(live);
      if (m.userData.flat) {
        geo = geo.toNonIndexed();
        geo.computeVertexNormals();
      }
      boxUV(geo);
      if (m.userData.livePreview) m.geometry.dispose();
      else m.userData.livePreview = m.geometry;
      m.geometry = geo;
      redraw();
    } catch {
      // Dois pontos no mesmo lugar no meio do arrasto: fica a última forma boa.
    }
  }
  function dropPreview() {
    const m = mesh();
    const old = m?.userData.livePreview as THREE.BufferGeometry | undefined;
    if (!m || !old) return;
    m.geometry.dispose();
    m.geometry = old;
    delete m.userData.livePreview;
    redraw();
  }

  async function save(changes: Partial<CurveSpec>) {
    if (!name) return false;
    const m = mesh();
    const shownGeo = m?.userData.livePreview ? m.geometry : null;
    const ok = await ctx.run("update_shape", { name, changes });
    if (ok && mesh()?.geometry !== shownGeo) shownGeo?.dispose();
    if (!ok) {
      dropPreview();
      sync(mesh(), true);
    }
    return Boolean(ok);
  }

  // Leva um ponto pra um lugar do mundo; na bezier as alças acompanham o ponto, e a alça oposta fica alinhada.
  function moveTo(start: CurveSpec, i: number, to: THREE.Vector3, loose: boolean) {
    const m = mesh()!;
    const local = m.worldToLocal(to.clone());
    const next = copy(start);
    const n = next.points.length;
    const at = (k: number) => new THREE.Vector3(...start.points[k]);
    const put = (k: number, v: THREE.Vector3) => (next.points[k] = v.toArray().map(r4) as P3);
    const around = (k: number) => (start.closed ? (k + n) % n : k >= 0 && k < n ? k : null);
    if (start.mode === "bezier" && i % 3 === 0) {
      const move = local.clone().sub(at(i));
      for (const k of [around(i - 1), around(i + 1)]) if (k !== null) put(k, at(k).add(move));
    } else if (start.mode === "bezier" && !loose) {
      const home = i % 3 === 1 ? i - 1 : around(i + 1)!;
      const twin = i % 3 === 1 ? around(home - 1) : around(home + 1);
      if (twin !== null) {
        const reach = at(twin).distanceTo(at(home));
        const dir = at(home).sub(local);
        if (dir.length() > 1e-6) put(twin, at(home).add(dir.setLength(reach)));
      }
    }
    put(i, local);
    live = next;
    preview();
    draw();
  }

  layer.addEventListener("pointerdown", (e) => {
    const dot = (e.target as HTMLElement).closest<HTMLElement>("[data-dot]");
    if (!dot || e.button !== 0 || !live || !mesh()) return;
    e.preventDefault();
    e.stopPropagation();
    const i = Number(dot.dataset.dot);
    const start = copy(live);
    const from = worldPoint(i);
    const rect = layer.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    // O ponto anda num plano de frente pra câmera, na profundidade em que ele está.
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(ctx.camera.getWorldDirection(new THREE.Vector3()), from);
    const under = (x: number, y: number) => {
      ray.setFromCamera(new THREE.Vector2(((x - rect.left) / rect.width) * 2 - 1, -((y - rect.top) / rect.height) * 2 + 1), ctx.camera);
      return ray.ray.intersectPlane(plane, new THREE.Vector3());
    };
    const grab = under(e.clientX, e.clientY) ?? from;
    let moved = false;
    let queued = 0;
    const move = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 3) return;
      moved = dragging = true;
      const to = under(ev.clientX, ev.clientY);
      if (!to) return;
      cancelAnimationFrame(queued);
      queued = requestAnimationFrame(() => moveTo(start, i, from.clone().add(to).sub(grab), ev.altKey));
    };
    const up = async (ev: PointerEvent) => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      removeEventListener("pointercancel", up);
      cancelAnimationFrame(queued);
      picked = i;
      if (moved && ev.type === "pointerup") {
        const to = under(ev.clientX, ev.clientY);
        if (to) moveTo(start, i, from.clone().add(to).sub(grab), ev.altKey);
        const points = live!.points;
        dragging = false;
        await save({ points });
      } else {
        dragging = false;
        dropPreview();
        live = start;
        draw();
      }
      ctx.refresh();
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
    addEventListener("pointercancel", up);
  });

  // Setas em cima do ponto escolhido, no lugar das setas da peça.
  let before: CurveSpec | null = null;
  function takeGizmo(): boolean {
    if (picked === null || !live || !mesh() || !ctx.translating()) return false;
    handle.position.copy(worldPoint(picked));
    handle.updateMatrixWorld(true);
    ctx.gizmo.attach(handle);
    return true;
  }
  const ownsGizmo = () => ctx.gizmo.object === handle;
  function gizmoStart() {
    before = live && copy(live);
    dragging = true;
  }
  function gizmoMove() {
    if (before && picked !== null) moveTo(before, picked, handle.position, false);
  }
  async function gizmoEnd() {
    dragging = false;
    if (before && live && JSON.stringify(before.points) !== JSON.stringify(live.points)) await save({ points: live.points });
    before = null;
    ctx.refresh();
  }

  function unpick(): boolean {
    if (picked === null) return false;
    picked = null;
    draw();
    ctx.refresh();
    return true;
  }

  const taperAt = (s: CurveSpec) => {
    const n = anchors(s).length;
    // Grossura de cada ponto, mesmo quando a receita veio com menos números que pontos.
    const t = s.taper?.length ? s.taper : [1];
    return Array.from({ length: n }, (_, k) => {
      if (t.length === n) return t[k];
      const f = (k / Math.max(1, n - 1)) * (t.length - 1);
      const i = Math.min(Math.floor(f), t.length - 1);
      return t[i] + ((t[i + 1] ?? t[i]) - t[i]) * (f - i);
    });
  };

  // Ponto novo no meio do trecho seguinte ao escolhido; no último ponto, a curva cresce na mesma direção.
  async function addPoint() {
    if (!live) return;
    const list = anchors(live);
    const n = list.length;
    const home = picked === null ? n - 1 : live.mode === "bezier" ? Math.min(n - 1, Math.round(picked / 3)) : picked;
    const v = (i: number) => new THREE.Vector3(...live!.points[(i + live!.points.length) % live!.points.length]);
    const taper = taperAt(live);
    const points = live.points.map((p) => [...p] as P3);
    const pt = (p: THREE.Vector3) => p.toArray().map(r4) as P3;
    const last = home === n - 1 && !live.closed;
    let next: number;
    if (live.mode === "bezier") {
      const i = home * 3;
      if (last) {
        const step = v(i).sub(v(i - 1));
        points.push(pt(v(i).add(step)), pt(v(i).addScaledVector(step, 2)), pt(v(i).addScaledVector(step, 3)));
        next = i + 3;
      } else {
        // Corta o trecho no meio sem mudar o desenho.
        const [a, b, c, d] = [v(i), v(i + 1), v(i + 2), v(i + 3)];
        const mid = (p: THREE.Vector3, q: THREE.Vector3) => p.clone().add(q).multiplyScalar(0.5);
        const [ab, bc, cd] = [mid(a, b), mid(b, c), mid(c, d)];
        const [abc, bcd] = [mid(ab, bc), mid(bc, cd)];
        points.splice(i + 1, 2, pt(ab), pt(abc), pt(mid(abc, bcd)), pt(bcd), pt(cd));
        next = i + 3;
      }
    } else if (last) {
      points.push(pt(v(home).add(v(home).sub(v(home - 1)))));
      next = home + 1;
    } else {
      const half =
        live.mode === "smooth"
          ? new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)), Boolean(live.closed), "centripetal").getPoint((home + 0.5) / (live.closed ? n : n - 1))
          : v(home).add(v(home + 1)).multiplyScalar(0.5);
      points.splice(home + 1, 0, pt(half));
      next = home + 1;
    }
    taper.splice(home + 1, 0, last ? taper[home] : (taper[home] + taper[(home + 1) % n]) / 2);
    picked = next;
    await save({ points, ...(live.taper ? { taper: taper.map(r4) } : {}) });
  }

  async function removePoint() {
    if (!live || picked === null) return ctx.toast("Clique num ponto da curva antes");
    const list = anchors(live);
    const n = list.length;
    if (n <= (live.closed ? 3 : 2)) return ctx.toast(`A curva precisa de pelo menos ${live.closed ? 3 : 2} pontos`);
    const taper = taperAt(live);
    const points = live.points.map((p) => [...p] as P3);
    let home = picked;
    if (live.mode === "bezier") {
      home = Math.min(n - 1, Math.round(picked / 3));
      if (home === 0) points.splice(0, 3);
      else if (home === n - 1 && !live.closed) points.splice(-3, 3);
      else points.splice(home * 3 - 1, 3);
      // Fechada que perdeu o primeiro ponto: as alças que sobraram continuam em ordem.
    } else points.splice(home, 1);
    taper.splice(home, 1);
    picked = null;
    await save({ points, ...(live.taper ? { taper: taper.some((t) => t > 0) ? taper.map(r4) : null } : {}) });
  }

  // Trocar o jeito da curva sem mudar por onde ela passa.
  async function setMode(mode: CurveSpec["mode"]) {
    if (!live || live.mode === mode) return;
    const stops = anchors(live).map((i) => new THREE.Vector3(...live!.points[i]));
    const n = stops.length;
    let points = stops;
    if (mode === "bezier") {
      points = [];
      const closed = live.closed;
      const near = (i: number) => stops[closed ? (i + n) % n : Math.min(n - 1, Math.max(0, i))];
      const lean = (i: number) => near(i + 1).clone().sub(near(i - 1)).multiplyScalar(closed || (i > 0 && i < n - 1) ? 1 / 6 : 1 / 3);
      for (let i = 0; i < (closed ? n : n - 1); i++) points.push(stops[i], stops[i].clone().add(lean(i)), near(i + 1).clone().sub(lean((i + 1) % n)));
      if (!closed) points.push(stops[n - 1]);
    }
    picked = null;
    await save({ mode, points: points.map((p) => p.toArray().map(r4) as P3) });
  }

  const field = (id: string, key: string, label: string, value: number, step: number) =>
    `<label><span>${label}${unitTag(key)}</span><input type="number" id="${id}" data-was="${shown(key, value)}" value="${shown(key, value)}" step="${shown(key, step)}"></label>`;
  const btn = (id: string, ic: string, label: string, tip: string) => `<button class="btn" id="${id}" title="${tip}">${icon(ic, 14)}${label}</button>`;
  const option = (v: string, label: string, now: string) => `<option value="${v}" ${v === now ? "selected" : ""}>${label}</option>`;

  function repeatable(): string[] {
    const out: string[] = [];
    const me = mesh();
    const visit = (o: THREE.Object3D) => {
      if (o !== me && !isRow(o) && !(o instanceof THREE.SkinnedMesh) && !(o instanceof THREE.Bone) && !(o instanceof THREE.Light) && !o.getObjectByName(name ?? "")) out.push(o.name);
      if (!isRow(o)) for (const c of o.children) visit(c);
    };
    for (const c of ctx.content.children) visit(c);
    return out.filter(Boolean);
  }

  function html(o: THREE.Object3D, esc: (s: string) => string): string {
    if (isRow(o)) {
      const a = o.userData.along as { count?: number; spacing?: number; between: boolean; upright: boolean; turn: number; offset: [number, number] };
      return (
        `<div data-ptab="object"><div class="sec"><div class="sec-title">Fila na curva</div><div class="op"><div class="fields">` +
        (a.count !== undefined ? field("row-count", "count", "Quantos", a.count, 1) : field("row-spacing", "along.spacing", "Distância", a.spacing!, 0.05)) +
        field("row-up", "along.up", "Altura", a.offset[1], 0.01) +
        field("row-side", "along.side", "Pro lado", a.offset[0], 0.01) +
        field("row-turn", "turn", "Girar cada", a.turn, 15) +
        `</div></div><label class="check"><input type="checkbox" id="row-between" ${a.between ? "checked" : ""}> Esticar uma em cada vão</label>` +
        `<label class="check"><input type="checkbox" id="row-upright" ${a.upright ? "checked" : ""}> Sempre em pé</label>` +
        `<p class="note">${o.children.length} peças. Mude a curva ou a primeira peça e a fila acompanha.</p></div></div>`
      );
    }
    if (!live || o.name !== name) return "";
    const names = repeatable();
    const stop = picked === null || isArm(live, picked) ? null : live.mode === "bezier" ? picked / 3 : picked;
    const p = picked === null ? null : live.points[picked];
    return (
      `<div data-ptab="mesh"><div class="sec"><div class="sec-title">Caminho</div>` +
      `<div class="prow"><span class="lbl">Jeito</span><select class="sel" id="cv-mode">${option("smooth", "Macia", live.mode)}${option("bezier", "Com alças", live.mode)}${option("straight", "Reta", live.mode)}</select></div>` +
      `<div class="prow"><span class="lbl">Pontas</span><select class="sel" id="cv-ends">${option("flat", "Retas", live.ends)}${live.profile ? "" : option("round", "Redondas", live.ends)}${option("open", "Abertas", live.ends)}</select></div>` +
      `<label class="check"><input type="checkbox" id="cv-closed" ${live.closed ? "checked" : ""}> Fechar a volta</label>` +
      (p
        ? `<div class="op"><div class="fields">${["x", "y", "z"].map((a, i) => field(`cv-${a}`, `position.${i}`, a.toUpperCase(), p[i], 0.01)).join("")}${stop === null ? "" : field("cv-thick", "taper", "Grossura %", r4(taperAt(live)[stop] * 100), 5)}</div></div>`
        : `<p class="note">Arraste as bolinhas pra mudar a curva. Clique numa pra ajustar ela.</p>`) +
      `<div class="curve-ops">${btn("cv-add", "plus", "Pôr ponto", "No meio do trecho, ou no fim da curva (E)")}${btn("cv-del", "minus", "Tirar ponto", "Tira o ponto escolhido (X)")}</div>` +
      `</div><div class="sec"><div class="sec-title">Repetir na curva</div>` +
      (names.length
        ? `<div class="prow"><span class="lbl">Objeto</span><select class="sel" id="cv-what">${names.map((n) => `<option>${esc(n)}</option>`).join("")}</select></div>` +
          `<div class="op"><div class="fields">${field("cv-gap", "along.spacing", "Distância", 0.5, 0.05)}</div>${btn("cv-repeat", "scatter", "Repetir", "Faz uma fila que acompanha a curva")}</div>`
        : `<p class="note">Crie um objeto (um poste, um elo) pra repetir ao longo da curva.</p>`) +
      `</div></div>`
    );
  }

  function wire(o: THREE.Object3D) {
    const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T | null;
    const onNum = (id: string, key: string, fn: (v: number) => void) => {
      const inp = el<HTMLInputElement>(id);
      inp?.addEventListener("change", () => (inp.value !== "" && Number.isFinite(Number(inp.value)) ? fn(stored(key, Number(inp.value))) : (inp.value = inp.dataset.was!)));
    };
    if (isRow(o)) {
      const row = (args: Record<string, unknown>) => void ctx.run("repeat_on_curve", { name: o.name, ...args });
      const [side, up] = o.userData.along.offset as [number, number];
      onNum("row-count", "count", (v) => row({ count: Math.max(1, Math.round(v)) }));
      onNum("row-spacing", "along.spacing", (v) => row({ spacing: v }));
      onNum("row-up", "along.up", (v) => row({ offset: [side, v] }));
      onNum("row-side", "along.side", (v) => row({ offset: [v, up] }));
      onNum("row-turn", "turn", (v) => row({ turn: v }));
      el<HTMLInputElement>("row-between")?.addEventListener("change", (e) => row({ between: (e.target as HTMLInputElement).checked }));
      el<HTMLInputElement>("row-upright")?.addEventListener("change", (e) => row({ upright: (e.target as HTMLInputElement).checked }));
      return;
    }
    if (!live || o.name !== name) return;
    el("cv-mode")?.addEventListener("change", (e) => void setMode((e.target as HTMLSelectElement).value as CurveSpec["mode"]));
    el("cv-ends")?.addEventListener("change", (e) => void save({ ends: (e.target as HTMLSelectElement).value as CurveSpec["ends"] }));
    el("cv-closed")?.addEventListener("change", async (e) => {
      const closed = (e.target as HTMLInputElement).checked;
      // Com alças, a volta fechada precisa das duas alças do trecho que liga o fim no começo.
      const pts = live!.points.map((p) => [...p] as P3);
      if (live!.mode === "bezier") {
        const v = (i: number) => new THREE.Vector3(...pts[i]);
        const n = pts.length;
        if (closed) pts.push(v(n - 1).multiplyScalar(2).sub(v(n - 2)).toArray().map(r4) as P3, v(0).multiplyScalar(2).sub(v(1)).toArray().map(r4) as P3);
        else pts.splice(-2, 2);
      }
      if (!(await save({ closed, points: pts }))) ctx.refresh();
    });
    (["x", "y", "z"] as const).forEach((a, i) =>
      onNum(`cv-${a}`, `position.${i}`, (v) => {
        const points = live!.points.map((p) => [...p] as P3);
        points[picked!][i] = v;
        void save({ points });
      }),
    );
    onNum("cv-thick", "taper", (v) => {
      const taper = taperAt(live!);
      taper[live!.mode === "bezier" ? picked! / 3 : picked!] = Math.max(0, v) / 100;
      void save({ taper: taper.map(r4) });
    });
    el("cv-add")?.addEventListener("click", () => void addPoint());
    el("cv-del")?.addEventListener("click", () => void removePoint());
    el("cv-repeat")?.addEventListener("click", async () => {
      const res = await ctx.run("repeat_on_curve", { name: el<HTMLSelectElement>("cv-what")!.value, curve: name!, spacing: stored("along.spacing", Number(el<HTMLInputElement>("cv-gap")!.value)) });
      const made = res?.content[0]?.text?.match(/^Fila "([^"]+)"/)?.[1];
      if (made) ctx.select(made);
    });
  }

  return {
    sync,
    frame: place,
    html,
    wire,
    takeGizmo,
    ownsGizmo,
    gizmoStart,
    gizmoMove,
    gizmoEnd,
    unpick,
    // E põe ponto, X tira: só com um ponto escolhido, pra não roubar as teclas da peça.
    key(k: string): boolean {
      if (picked === null) return false;
      if (k === "e") void addPoint();
      else if (k === "x" || k === "delete" || k === "backspace") void removePoint();
      else if (k === "escape") unpick();
      else return false;
      return true;
    },
  };
}
