import { fileName, keys, mac } from "./keys.js";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { TransformControls } from "three/examples/jsm/controls/TransformControls.js";
import { ViewHelper } from "three/examples/jsm/helpers/ViewHelper.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { OutlinePass } from "three/examples/jsm/postprocessing/OutlinePass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { createFocus } from "./focus.js";
import { createGamePanel } from "./game-panel.js";
import { createFitPanel } from "./fit-panel.js";
import { createIdle } from "./idle.js";
import { createBatch } from "./batch.js";
import { createCorner } from "./corner.js";
import { createPace } from "./pace.js";
import { createTrash } from "./trash.js";
import { createLightIcons, isLight, lightInfo, lightPanel, nightBox, wireLightPanel } from "./lights-view.js";
import { createScatterPanel } from "./scatter-panel.js";
import { personForm, wirePerson } from "./person-form.js";
import { createAnimPanel } from "./anim-panel.js";
import { shapesHtml, wireShapes } from "./shape-panel.js";
import { isSoft, rigHtml, wireRig } from "./rig.js";
import { boneHelper, frame, loadInto, makeStage, type Vec3 } from "./stage.js";
import { icon, shapeIcon } from "./icons.js";
import { applyTextures, textureKinds } from "./textures.js";
import { createEditMode } from "./editmode.js";
import { createCut } from "./cut.js";
import { createTutorial } from "./tutorial.js";
import { createSculptor } from "./sculptor.js";
import { createPainter } from "./painter.js";
import { mirrorCopy, mirrorHtml, mirrorSame, wireMirror } from "./mirror-panel.js";
import { createImages, imageHtml } from "./image-panel.js";
import { createDetailPanel } from "./detail-panel.js";
import { createUvPanel } from "./uv-panel.js";
import { createImport } from "./import-ui.js";
import { modifiersHtml, wireModifiers } from "./modifiers-panel.js";
import { createExportMenu } from "./export-menu.js";
import { receivePictures } from "./pictures.js";
import { fieldStep, isLength, openSettings, prefs, shown, startSettings, stored, unitTag, type Unit } from "./settings.js";
import { textHtml, wireText } from "./text-panel.js";
import { createCurveEdit } from "./curve-edit.js";
import { smartKinds, smartPresets, type SmartSpec } from "../smart-presets.js";
import type { Activity, ProjectInfo, ToolResult } from "./viewer.js";

type Tool = "select" | "translate" | "rotate" | "scale";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const degs = (e: THREE.Euler): Vec3 => [r3(THREE.MathUtils.radToDeg(e.x)), r3(THREE.MathUtils.radToDeg(e.y)), r3(THREE.MathUtils.radToDeg(e.z))];
const vec = (v: THREE.Vector3): Vec3 => [r3(v.x), r3(v.y), r3(v.z)];

function esc(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

// Conta simples nos campos ("0.5*2", "1/3", "-(2+1)"), sem eval: a janela proíbe código dinâmico.
export function calc(src: string): number {
  const s = src.replace(/,/g, ".").replace(/\s+/g, "");
  let i = 0;
  const num = (): number => {
    if (s[i] === "(") {
      i++;
      const v = sum();
      if (s[i++] !== ")") throw new Error("parêntese");
      return v;
    }
    if (s[i] === "-") {
      i++;
      return -num();
    }
    if (s[i] === "+") {
      i++;
      return num();
    }
    const m = /^\d*\.?\d+(e[-+]?\d+)?/i.exec(s.slice(i));
    if (!m) throw new Error("número");
    i += m[0].length;
    return Number(m[0]);
  };
  const prod = (): number => {
    let v = num();
    while (s[i] === "*" || s[i] === "/") v = s[i++] === "*" ? v * num() : v / num();
    return v;
  };
  const sum = (): number => {
    let v = prod();
    while (s[i] === "+" || s[i] === "-") v = s[i++] === "+" ? v + prod() : v - prod();
    return v;
  };
  const v = sum();
  if (i !== s.length) throw new Error("sobrou texto");
  return v;
}

function fillIcons(root: ParentNode = document) {
  root.querySelectorAll<HTMLElement>("[data-icon]").forEach((el) => {
    el.outerHTML = icon(el.dataset.icon!);
  });
}

function kindOf(o: THREE.Object3D): { label: string; icon: string } {
  if (o instanceof THREE.Bone) return { label: "Osso", icon: "bone" };
  if (isLight(o)) return lightInfo[o.userData.light.type as keyof typeof lightInfo];
  if (o instanceof THREE.Mesh) {
    const shape = o.userData.shape as string | undefined;
    const names: Record<string, string> = { box: "Caixa", sphere: "Esfera", cylinder: "Cilindro", cone: "Cone", torus: "Rosca", capsule: "Cápsula", extrude: "Contorno", lathe: "Torno", loft: "Pele", curve: "Curva", text: "Texto", mesh: "Malha" };
    return { label: shape ? names[shape] ?? shape : "Malha", icon: shapeIcon[shape ?? ""] ?? "box" };
  }
  return { label: "Grupo", icon: "group" };
}

export function startEditor() {
  fillIcons();
  if (!mac) {
    document.documentElement.classList.add("win");
    // Os atalhos escritos direto na página.
    for (const el of document.querySelectorAll<HTMLElement>("[data-tip]")) el.dataset.tip = keys(el.dataset.tip!);
    for (const el of document.querySelectorAll<HTMLElement>("[title]")) el.title = keys(el.title);
    for (const el of document.querySelectorAll("kbd")) el.textContent = keys(el.textContent!);
  }

  // Área 3D
  const host = $("canvas-host");
  const renderer = new THREE.WebGLRenderer({ antialias: false, depth: false });
  renderer.setPixelRatio(window.devicePixelRatio);
  host.appendChild(renderer.domElement);
  const stage = makeStage(renderer);
  const { world, content, grid } = stage;
  world.matrixWorldAutoUpdate = false;
  // Janela escondida, minimizada ou tapada: o processo principal para de mandar a cena até ela voltar.
  document.addEventListener("visibilitychange", () => window.creator.setAwake(!document.hidden));
  window.creator.setAwake(!document.hidden);

  // Fundo em degradê, mais claro em cima, como um estúdio.
  const bg = document.createElement("canvas");
  bg.width = 2;
  bg.height = 256;
  const g = bg.getContext("2d")!;
  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, "#1f1f22");
  grad.addColorStop(0.6, "#141416");
  grad.addColorStop(1, "#0e0e0f");
  g.fillStyle = grad;
  g.fillRect(0, 0, 2, 256);
  const bgTex = new THREE.CanvasTexture(bg);
  bgTex.colorSpace = THREE.SRGBColorSpace;
  world.background = bgTex;

  const camera = new THREE.PerspectiveCamera(40, 1, 0.01, 1000);
  camera.position.set(3, 2.4, 3.6);
  const orbit = new OrbitControls(camera, renderer.domElement);
  orbit.target.set(0, 0.6, 0);
  orbit.enableDamping = true;
  orbit.dampingFactor = 0.12;

  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(world, camera));
  const outline = new OutlinePass(new THREE.Vector2(1, 1), world, camera);
  outline.visibleEdgeColor.set("#ff5b1f");
  outline.hiddenEdgeColor.set("#7a2a10");
  outline.edgeStrength = 4;
  outline.edgeThickness = 1;
  outline.edgeGlow = 0;
  composer.addPass(outline);
  composer.addPass(new OutputPass());

  const idle = createIdle(renderer, camera, host);
  (window as unknown as { __idle: unknown }).__idle = idle;
  // Pro medidor de gasto (test/gasto.ts) e pras fotos de comparação.
  (window as unknown as { __view: unknown }).__view = { renderer, composer, camera, world, content, orbit, draw: () => draw(), lots: () => batch.lots, apart: (yes: boolean) => (noLots = yes) };
  const viewHelper = new ViewHelper(camera, renderer.domElement);
  viewHelper.center = orbit.target;
  let noLots = false;
  const drawCorner = createCorner(viewHelper, renderer.domElement);
  const batch = createBatch(world, content, camera);
  renderer.autoClear = false;

  const gizmo = new TransformControls(camera, renderer.domElement);
  gizmo.setSize(0.85);
  world.add(gizmo.getHelper());

  // Estado
  let selected: string | null = null;
  // Tudo ou várias peças: as setas mexem num ponto no meio delas, e elas acompanham.
  let all = false;
  let many: string[] = [];
  let adding = false;
  const pivot = new THREE.Object3D();
  world.add(pivot);
  let allDrag: { start: THREE.Vector3; parts: { o: THREE.Object3D; base: THREE.Matrix4; up: THREE.Matrix4 }[] } | null = null;
  let tool: Tool = "translate";
  let clips: THREE.AnimationClip[] = [];
  let mixer: THREE.AnimationMixer | null = null;
  let action: THREE.AnimationAction | null = null;
  let playing = false;
  let bones: THREE.SkeletonHelper | null = null;
  let showBones = true;
  let userCamera = false;
  let history = { undo: null as string | null, redo: null as string | null };
  const collapsed = new Set<string>();

  const edit = createEditMode({
    world,
    content,
    camera,
    dom: renderer.domElement,
    gizmo,
    orbit,
    run: (t, a) => run(t, a),
    toast: (t, e) => toast(t, e),
    tool: () => tool,
    setTool: (t) => setTool(t),
    xray: () => shading === "wire" || shading === "xray",
    changed: () => editChanged(),
    seam: (n, edges, mode) => uvPanel.seam(n, edges, mode),
    redraw: () => renderProps(),
  });
  (window as unknown as { __editMode: unknown }).__editMode = edit;

  const tutorial = createTutorial({
    orbit,
    painting: () => painter.active,
    empty: () => !content.children.length,
    pick: () => {
      if (!current() && content.children[0]) select(content.children[0].name);
      if (!painter.active) setTool("translate");
    },
  });
  $("empty-learn").addEventListener("click", () => tutorial.start());
  const painter = createPainter({
    host: $("canvas-host"),
    canvas: renderer.domElement,
    world,
    content,
    camera,
    run: (t, a) => run(t, a),
    toast: (t, e) => toast(t, e),
    changed: () => {
      if (painter.active) {
        sculptor.stop();
        // Na pose parada, com as cores à mostra.
        stopForPaint();
        setShading("material");
      } else if (clips.length) setClip(clipSel.value);
      select(current(), true);
    },
  });
  const curve = createCurveEdit({
    host: $("canvas-host"),
    world,
    content,
    camera,
    gizmo,
    run: (t, a) => run(t, a),
    toast: (t, e) => toast(t, e),
    select: (n) => select(n),
    refresh: () => select(current(), true),
    translating: () => tool === "translate",
  });
  const sculptor = createSculptor({
    host: $("canvas-host"),
    canvas: renderer.domElement,
    content,
    camera,
    selected: () => obj(selected),
    run: (t, a) => run(t, a),
    toast: (t, e) => toast(t, e),
    changed: () => {
      if (sculptor.active) {
        painter.stop();
        stopForPaint();
      } else if (clips.length) setClip(clipSel.value);
      select(current(), true);
    },
  });
  const brushing = () => painter.active || sculptor.active;
  function stopForPaint() {
    cut.cancel();
    if (edit.active) edit.exit();
    if (focus.active) focus.exit();
    stopAnimation();
    mixer?.stopAllAction();
  }
  const cut = createCut({ run: (t, a) => run(t, a), toast: (t, e) => toast(t, e), obj: (n) => obj(n), select: (n) => select(n), changed: () => renderSelBar() });

  const images = createImages({ run: (t, a) => run(t, a), toast: (t, e) => toast(t, e), select: (n) => select(n), canvas: renderer.domElement, host: $("canvas-host"), camera: () => camera, content, look: (m) => realMats(m)[0] });
  const uvPanel = createUvPanel((t, a) => run(t, a), (t, e) => toast(t, e), content, world, (m) => realMats(m)[0]);
  const detailPanel = createDetailPanel((t, a) => run(t, a), (t, e) => toast(t, e), (n) => select(n), (m) => realMats(m)[0]);
  Object.assign(window, { __images: images, __content: content });

  // Ações: sempre pelas mesmas ferramentas da IA.
  async function run(tool: string, args: Record<string, unknown> = {}): Promise<ToolResult | null> {
    const res = await window.creator.invoke(tool, args);
    idle.changed();
    if (res.isError) {
      toast(res.content[0]?.text ?? "Erro", true);
      return null;
    }
    tutorial.did(tool);
    return res;
  }

  function createdName(res: ToolResult | null): string | null {
    const m = res?.content[0]?.text?.match(/^(?:Grupo |Osso |Criado |Fila )?"([^"]+)"/);
    return m ? m[1] : null;
  }

  let toastTimer = 0;
  function toast(text: string, err = false) {
    const el = $("toast");
    el.textContent = keys(text);
    el.classList.toggle("err", err);
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => (el.hidden = true), Math.max(err ? 4200 : 2200, text.length * 50));
  }

  function obj(name: string | null): THREE.Object3D | null {
    return name ? content.getObjectByName(name) ?? null : null;
  }

  // Luz não tem malha: pra enquadrar, vale um cubinho em volta dela.
  function boxOf(o: THREE.Object3D): THREE.Box3 {
    const box = new THREE.Box3().setFromObject(o);
    if (box.isEmpty() && isLight(o)) box.setFromCenterAndSize(o.getWorldPosition(new THREE.Vector3()), new THREE.Vector3(1, 1, 1));
    return box;
  }
  const isNight = () => ((content.userData.ambient as number | undefined) ?? 1) < 0.5;

  function isSkinned(o: THREE.Object3D | null): o is THREE.SkinnedMesh {
    return o instanceof THREE.SkinnedMesh;
  }

  // Seleção
  function select(name: string | null, fromMain = false) {
    all = name === "*" && content.children.length > 0;
    many = name?.includes("\n") ? outermost(name.split("\n").filter((n) => obj(n))) : [];
    if (many.length === 1) [name, many] = [many[0], []];
    selected = name && !many.length && obj(name) ? name : null;
    if (edit.active && selected !== edit.name) edit.exit();
    const o = obj(selected);
    if (o instanceof THREE.Mesh) ownMaterial(o);
    // Em foco a peça fica limpa, sem contorno nem setas; escolher algo de fora leva o foco pra lá.
    if (focus.active && selected && focus.name !== null && selected !== focus.name && !focus.contains(selected)) focus.enter(selected);
    outline.selectedObjects = brushing() ? [] : several() && !focus.active ? targets() : o && !edit.active && !(focus.active && selected === focus.name) ? [o] : [];
    // Sem malha nenhuma (só luz), o contorno sairia em volta das setas de mover.
    outline.selectedObjects = outline.selectedObjects.filter((x) => {
      let mesh = false;
      x.traverse((c) => (mesh ||= c instanceof THREE.Mesh));
      return mesh;
    });
    curve.sync(o, !several() && !edit.active && !brushing() && !focus.active);
    // Peça presa em osso é movida pelo osso; a malha de pele não tem transformação própria.
    if (edit.active) editChanged();
    else if (brushing()) gizmo.detach();
    // Animando, o personagem é mexido pelas alças; as setas ficam pra osso e peça solta.
    else if (animPanel.active && (several() || (o && !(o instanceof THREE.Bone) && o.getObjectByProperty("isBone", true)))) gizmo.detach();
    else if (several() && tool !== "select" && !focus.active) attachAll();
    else if (curve.takeGizmo()) {
      // As setas ficaram no ponto escolhido da curva.
    } else if (o && tool !== "select" && !isSkinned(o) && !focus.active) gizmo.attach(o);
    else gizmo.detach();
    if (!edit.active) $("vp-sel").textContent = several() ? manyLabel() : selected ?? "";
    if (!fromMain) window.creator.setSelection(current());
    renderOutliner();
    renderProps();
    renderSelBar();
    if (!fromMain) scatterPanel.render();
    fit?.selected();
    lightIcons.sync(selected, (x) => !focus.active || focus.contains(x.name));
  }
  const several = () => all || many.length > 1;
  const current = () => (all ? "*" : many.length ? many.join("\n") : selected);
  const manyLabel = () => (all ? "Tudo selecionado" : `${many.length} selecionados`);
  const targets = () => (all ? [...content.children] : many.map((n) => obj(n)!).filter(Boolean));

  // Quem já está dentro de um grupo escolhido não entra de novo.
  function outermost(names: string[]): string[] {
    const set = new Set(names);
    return [...set].filter((n) => {
      for (let p = obj(n)?.parent; p; p = p.parent) if (set.has(p.name)) return false;
      return true;
    });
  }
  // Soma ou tira uma peça da seleção.
  function toggleIn(name: string) {
    const now = many.length ? many : selected ? [selected] : [];
    const near = (a: string, b: string) => {
      for (let p = obj(a)?.parent; p; p = p.parent) if (p.name === b) return true;
      return false;
    };
    select(now.includes(name) ? now.filter((n) => n !== name).join("\n") : [...now.filter((n) => !near(name, n) && !near(n, name)), name].join("\n"));
  }
  // Peças com o meio dentro do retângulo; grupo todo dentro vira o grupo.
  function boxPick(x0: number, y0: number, x1: number, y1: number) {
    const rect = renderer.domElement.getBoundingClientRect();
    const hit = new Set<THREE.Object3D>();
    world.updateMatrixWorld(true);
    content.traverse((o) => {
      if (!(o instanceof THREE.Mesh) || !o.visible) return;
      const c = new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3()).project(camera);
      const x = rect.left + ((c.x + 1) / 2) * rect.width;
      const y = rect.top + ((1 - c.y) / 2) * rect.height;
      if (c.z < 1 && x >= x0 && x <= x1 && y >= y0 && y <= y1) hit.add(o);
    });
    const names: string[] = [];
    const visit = (o: THREE.Object3D): void => {
      const meshes: THREE.Object3D[] = [];
      o.traverse((c) => c instanceof THREE.Mesh && meshes.push(c));
      if (meshes.length && meshes.every((m) => hit.has(m))) names.push(o.name);
      else {
        if (hit.has(o)) names.push(o.name);
        else for (const c of o.children) visit(c);
      }
    };
    for (const c of content.children) visit(c);
    const now = many.length ? many : selected ? [selected] : [];
    if (names.length) select([...new Set([...now, ...names])].join("\n"));
  }

  function attachAll() {
    if (allDrag) return;
    world.updateMatrixWorld(true);
    const box = new THREE.Box3();
    for (const o of targets()) box.expandByObject(o);
    if (box.isEmpty()) box.setFromCenterAndSize(targets()[0]?.getWorldPosition(new THREE.Vector3()) ?? new THREE.Vector3(), new THREE.Vector3());
    box.getCenter(pivot.position);
    // O tamanho muda a partir da base, pra nada afundar no chão.
    if (tool === "scale") pivot.position.y = box.min.y;
    pivot.quaternion.identity();
    pivot.scale.set(1, 1, 1);
    pivot.updateMatrixWorld(true);
    gizmo.attach(pivot);
  }
  function startDragAll() {
    world.updateMatrixWorld(true);
    allDrag = { start: pivot.position.clone(), parts: targets().map((o) => ({ o, base: o.matrix.clone(), up: o.parent!.matrixWorld.clone() })) };
  }
  function dragAll() {
    if (!allDrag) return;
    // Sempre por igual: vale o lado que a pessoa mais puxou.
    const s = pivot.scale.toArray().reduce((a, b) => (Math.abs(b - 1) > Math.abs(a - 1) ? b : a), 1);
    pivot.scale.setScalar(Number.isFinite(s) ? Math.min(100, Math.max(0.01, s)) : 1);
    pivot.updateMatrix();
    const m = pivot.matrix.clone().multiply(new THREE.Matrix4().makeTranslation(allDrag.start.clone().negate()));
    for (const { o, base, up } of allDrag.parts) {
      o.matrixAutoUpdate = false;
      o.matrix.copy(up).invert().multiply(m).multiply(up).multiply(base);
      o.updateMatrixWorld(true);
    }
  }
  async function endDragAll() {
    const d = allDrag;
    allDrag = null;
    if (!d) return;
    pivot.updateMatrix();
    if (pivot.matrix.equals(new THREE.Matrix4().makeTranslation(d.start))) return;
    const res = await run("transform_objects", {
      names: all ? undefined : many,
      move: vec(pivot.position.clone().sub(d.start)),
      rotate: degs(pivot.rotation),
      scale: pivot.scale.x,
      pivot: d.start.toArray(),
    });
    if (res) return;
    for (const { o, base } of d.parts) {
      o.matrix.copy(base);
      o.updateMatrixWorld(true);
    }
  }

  function selectEverything() {
    if (edit.active) return edit.selectAll();
    if (focus.active) focus.exit();
    if (!content.children.length) return toast("A cena está vazia. Adicione uma peça primeiro.");
    if (tool === "select") tool = "translate";
    select("*");
    setTool(tool);
  }
  const toggleAll = () => (all ? select(null) : selectEverything());
  $("tool-all").addEventListener("click", toggleAll);
  $("sel-all").addEventListener("click", toggleAll);
  $("sel-many").addEventListener("click", () => {
    adding = !adding;
    renderSelBar();
  });
  $("sel-group").addEventListener("click", () => void groupSelected());
  async function groupSelected() {
    if (!several()) return;
    const n = createdName(await run("group_objects", { names: targets().map((o) => o.name) }));
    if (n) {
      adding = false;
      select(n);
      toast(`Agora é um grupo só: ${n}`);
    }
  }
  $("sel-paint").addEventListener("click", () => painter.start());
  $("sel-sculpt").addEventListener("click", () => sculptor.start());
  $("sel-dup").addEventListener("click", () => void duplicate());
  $("sel-del").addEventListener("click", () => void remove());
  $("sel-360").addEventListener("click", () => toggleFocus());
  $("sel-parent").addEventListener("click", () => select($("sel-parent").dataset.name!));
  // Pelo menu do Mac: num campo de texto, seleciona o texto dele.
  window.creator.onSelectAll(() => {
    const el = document.activeElement;
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) el.select();
    else selectEverything();
  });

  // Barra de baixo: diz com palavras o que está selecionado e o que dá pra fazer.
  const hints: Record<Tool, string> = {
    select: "Escolha abaixo o que fazer",
    translate: "Puxe uma seta colorida pra mover",
    rotate: "Puxe um dos anéis pra girar",
    scale: "Puxe um dos quadradinhos pra mudar o tamanho",
  };
  function renderSelBar() {
    const o = obj(selected);
    const any = several() || Boolean(o);
    $("tool-all").setAttribute("aria-pressed", String(all));
    $("sel-bar").hidden = brushing() || cut.active || edit.active || focus.active || !content.children.length;
    $("sel-actions").hidden = !any;
    $("sel-name").hidden = !any;
    $("sel-name").textContent = several() ? manyLabel() : selected ?? "";
    $("sel-many").setAttribute("aria-pressed", String(adding));
    $("sel-sculpt").hidden = !(o instanceof THREE.Mesh) || isSkinned(o);
    $("sel-many").hidden = all;
    $("sel-360").hidden = many.length > 0;
    $("sel-group").hidden = !several();
    $("sel-hint").textContent = adding ? "Clique em cada peça que você quer; clique de novo pra tirar" : !any ? "Clique numa peça pra mexer nela, ou pegue tudo de uma vez" : isSkinned(o) ? isSoft(o!) ? "Esta peça dobra com o esqueleto: gire um osso" : "Esta peça segue um osso: mova o osso" : hints[tool];
    $("sel-all-label").textContent = all ? "Desmarcar" : "Selecionar tudo";
    const up = o ? (o.userData.source?.parent as string | undefined) || (o.parent !== content ? o.parent?.name : "") : "";
    const parent = $("sel-parent");
    parent.hidden = !up || !obj(up);
    parent.dataset.name = up || "";
    parent.textContent = `Pegar o grupo todo: ${up}`;
  }

  // Modo de edição: Tab entra e sai; a seleção de vértices, arestas e faces mora no editmode.ts.
  function toggleEdit() {
    painter.stop();
    sculptor.stop();
    cut.cancel();
    if (edit.active) edit.exit();
    else if (edit.enter(obj(selected))) {
      userCamera = true;
      ptab = "mesh";
    }
    select(selected, true);
  }
  function editChanged() {
    edit.syncGizmo();
    $("vp-sel").textContent = edit.active ? `${selected ?? ""} · ${edit.countText()}` : selected ?? "";
  }
  $("tool-edit").addEventListener("click", () => toggleEdit());

  function setTool(t: Tool) {
    tool = t;
    if (t !== "select") gizmo.setMode(t);
    document.querySelectorAll<HTMLButtonElement>("[data-tool]").forEach((b) => b.classList.toggle("on", b.dataset.tool === t));
    select(current(), true);
  }

  gizmo.addEventListener("dragging-changed", (e) => {
    orbit.enabled = !e.value;
    if (edit.ownsGizmo()) {
      if (e.value) edit.dragStart();
      else void edit.dragEnd();
      return;
    }
    if (curve.ownsGizmo()) return void (e.value ? curve.gizmoStart() : curve.gizmoEnd());
    if (e.value) {
      stopAnimation();
      if (gizmo.object === pivot) startDragAll();
      return;
    }
    if (gizmo.object === pivot || allDrag) return void endDragAll();
    const o = gizmo.object;
    if (o && animPanel.active && tool !== "select") return void animPanel.record(o, tool);
    if (o) void run("update_object", { name: o.name, position: vec(o.position), rotation: degs(o.rotation), scale: vec(o.scale) });
  });
  gizmo.addEventListener("objectChange", () => (edit.ownsGizmo() ? edit.dragMove() : curve.ownsGizmo() ? curve.gizmoMove() : allDrag ? dragAll() : renderPropsValues()));

  // Clique sem arrastar seleciona; clique no vazio desmarca.
  const ray = new THREE.Raycaster();
  let down: { x: number; y: number } | null = null;
  renderer.domElement.addEventListener("pointerdown", (e) => {
    down = { x: e.clientX, y: e.clientY };
    edit.pointerDown(e);
  });
  // Segurar Shift e arrastar desenha um retângulo em volta das peças.
  const boxEl = $("boxsel");
  renderer.domElement.addEventListener(
    "pointerdown",
    (e) => {
      if (!e.shiftKey || e.button !== 0 || edit.active || focus.active || gizmo.axis) return;
      orbit.enabled = false;
      const host = renderer.domElement.getBoundingClientRect();
      const [x0, y0] = [e.clientX, e.clientY];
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
        removeEventListener("pointercancel", up);
        orbit.enabled = true;
        boxEl.hidden = true;
        if (moved && ev.type === "pointerup") boxPick(Math.min(x0, ev.clientX), Math.min(y0, ev.clientY), Math.max(x0, ev.clientX), Math.max(y0, ev.clientY));
      };
      addEventListener("pointermove", move);
      addEventListener("pointerup", up);
      addEventListener("pointercancel", up);
    },
    true,
  );
  renderer.domElement.addEventListener("pointerup", (e) => {
    if (!down || gizmo.dragging) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    down = null;
    if (moved > 4) return;
    if (viewHelper.handleClick(e)) return;
    if (edit.active) return edit.clickAt(e.clientX, e.clientY, e.shiftKey, e.altKey);
    const rect = renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hit = ray.intersectObjects(content.children, true).find((h) => h.object.visible);
    if (cut.pick(hit?.object.name ?? null)) return;
    if (e.shiftKey || adding) {
      if (hit) toggleIn(hit.object.name);
      return;
    }
    select(hit ? hit.object.name : null);
  });
  renderer.domElement.addEventListener("dblclick", (e) => edit.active && edit.loopAt(e.clientX, e.clientY));
  // Câmera desliza até o enquadramento novo em vez de pular; mexer com o mouse cancela.
  const camGoal = { pos: new THREE.Vector3(), target: new THREE.Vector3(), up: new THREE.Vector3(0, 1, 0), active: false };
  function glideTo(build: (cam: THREE.PerspectiveCamera) => THREE.Vector3) {
    const probe = camera.clone();
    const target = build(probe);
    camGoal.pos.copy(probe.position);
    camGoal.target.copy(target);
    camGoal.up.copy(probe.up);
    camera.near = probe.near;
    camera.far = probe.far;
    camera.updateProjectionMatrix();
    camGoal.active = true;
  }
  function stepCamera(dt: number) {
    if (!camGoal.active) return;
    const k = prefs.reduceMotion ? 1 : 1 - Math.exp(-dt * 7);
    camera.position.lerp(camGoal.pos, k);
    orbit.target.lerp(camGoal.target, k);
    camera.up.lerp(camGoal.up, k).normalize();
    if (camera.position.distanceTo(camGoal.pos) < 1e-4 && orbit.target.distanceTo(camGoal.target) < 1e-4) camGoal.active = false;
  }
  orbit.addEventListener("start", () => {
    userCamera = true;
    camGoal.active = false;
  });

  const focus = createFocus({
    content,
    camera,
    orbit,
    floor: [grid, stage.shadow],
    gliding: () => camGoal.active,
    stopGlide: () => (camGoal.active = false),
    frame: (n) => focusOn(n),
    glideBack: (pos, target) =>
      glideTo((cam) => {
        cam.position.copy(pos);
        const d = pos.distanceTo(target);
        cam.near = d / 1000;
        cam.far = d * 200;
        return target.clone();
      }),
    changed: () => {
      if (bones) bones.visible = showBones && !focus.active;
      select(current(), true);
    },
  });
  const lightIcons = createLightIcons({ content, camera, select: (n) => select(n) });
  // Só leitura, pro teste da janela conferir a câmera e o que aparece.
  (window as any).__focusState = () => {
    const shown: string[] = [];
    content.traverse((x) => x instanceof THREE.Mesh && x.layers.test(camera.layers) && shown.push(x.name));
    const d = camera.position.clone().sub(orbit.target);
    const p = pivot.position.clone().project(camera);
    const r = renderer.domElement.getBoundingClientRect();
    return { pivot: [r.left + ((p.x + 1) / 2) * r.width, r.top + ((1 - p.y) / 2) * r.height], shown, floor: grid.visible, targetY: orbit.target.y, angle: Math.atan2(d.x, d.z), distance: d.length() };
  };
  (window as any).__modState = (name: string) => {
    const g = (obj(name) as THREE.Mesh).geometry;
    return { triangles: (g.index ? g.index.count : g.getAttribute("position").count) / 3 };
  };
  // Entra no que está selecionado; se já é ele que está em foco, sai.
  function toggleFocus() {
    if (focus.active && (!selected || selected === focus.name)) return focus.exit();
    if (!focus.enter(selected)) toast("Não há nada pra focar.");
  }
  $("tool-focus").addEventListener("click", toggleFocus);

  // Cena vinda do app
  window.creator.onScene(({ data, history: h, selection }) => {
    history = h;
    const playingClip = action?.getClip().name ?? null;
    const t = action?.time ?? 0;
    gizmo.detach();
    allDrag = null;
    void receivePictures(data);
    trash.before();
    clips = loadInto(content, data);
    animPanel.remember();
    applyTextures(content);
    stage.setAmbient((content.userData.ambient as number | undefined) ?? 1);
    applyShading();
    trash.after();
    batch.changed();
    pace.reset();
    for (const c of cursors.values()) c.goal = undefined;
    idle.changed();
    edit.sceneChanged();
    sculptor.sceneChanged();
    bones?.removeFromParent();
    bones?.dispose();
    bones = boneHelper(content);
    if (bones) {
      bones.visible = showBones && !focus.active;
      world.add(bones);
    }
    world.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(content);
    let lit = false;
    content.traverse((o) => (lit ||= isLight(o)));
    $("empty").hidden = !box.isEmpty() || lit;
    stage.fitShadow(box);
    focus.sceneChanged();
    cut.sceneChanged();
    if (box.isEmpty()) userCamera = false;
    else if (!userCamera && prefs.followAI) {
      glideTo((cam) => frame(cam, box, "iso", 1.35));
    }
    renderTimeline(playingClip, t);
    if (wanted) playClip(wanted);
    if (wantedStill && clips.some((c) => c.name === wantedStill)) {
      openClip(wantedStill);
      wantedStill = null;
    }
    if (toAnimate) animate(toAnimate);
    animPanel.sceneChanged();
    select(selection ?? current(), true);
    renderHistory();
    renderCount();
    scatterPanel.render();
    game.sceneChanged();
    fit.sceneChanged();
  });

  window.creator.onSelect((name) => {
    select(name, true);
    idle.changed();
  });

  // Lista da cena
  function effectiveChildren(): Map<THREE.Object3D, THREE.Object3D[]> {
    // Peças presas em osso aparecem dentro do grupo original, não da malha de pele.
    const map = new Map<THREE.Object3D, THREE.Object3D[]>();
    const add = (p: THREE.Object3D, c: THREE.Object3D) => {
      const list = map.get(p);
      if (list) list.push(c);
      else map.set(p, [c]);
    };
    content.traverse((o) => {
      if (o === content) return;
      const srcParent = o.userData.source?.parent as string | undefined;
      const parent = srcParent ? content.getObjectByName(srcParent) ?? o.parent! : o.parent!;
      add(parent, o);
    });
    return map;
  }

  let treeHtml = "";
  function renderOutliner() {
    const tree = $("outliner");
    const kids = effectiveChildren();
    const rows: string[] = [];
    const picked = new Set(many);
    const walk = (o: THREE.Object3D, depth: number) => {
      const children = kids.get(o) ?? [];
      const k = kindOf(o);
      const open = !collapsed.has(o.name);
      const twisty = children.length
        ? `<button class="tw" data-toggle="${esc(o.name)}" aria-label="${open ? "Recolher" : "Expandir"}">${icon(open ? "chevronDown" : "chevronRight", 12)}</button>`
        : `<span class="tw"></span>`;
      const meta = o.userData.bone || isSoft(o) ? `${icon("link", 12)}` : "";
      rows.push(
        `<div class="row${o.name === selected || all || picked.has(o.name) ? " sel" : ""}" role="treeitem" aria-selected="${o.name === selected || all || picked.has(o.name)}" data-name="${esc(o.name)}" style="padding-left:${6 + depth * 14}px">` +
          `${twisty}<span class="ic">${icon(k.icon, 14)}</span><span class="nm">${esc(o.name)}</span><span class="meta">${meta}</span></div>`,
      );
      if (open) for (const c of children) walk(c, depth + 1);
    };
    for (const c of kids.get(content) ?? []) walk(c, 0);
    // Mover ou pintar não muda a lista: refazer milhares de linhas custava mais que desenhar a cena.
    const html = rows.length ? rows.join("") : `<div class="tree-empty">Nenhum objeto ainda.</div>`;
    if (html === treeHtml) return;
    treeHtml = html;
    tree.innerHTML = html;
  }

  $("outliner").addEventListener("click", (e) => {
    const t = e.target as HTMLElement;
    const toggle = t.closest<HTMLElement>("[data-toggle]");
    if (toggle) {
      const n = toggle.dataset.toggle!;
      collapsed.has(n) ? collapsed.delete(n) : collapsed.add(n);
      renderOutliner();
      return;
    }
    const row = t.closest<HTMLElement>(".row");
    if (!row || cut.pick(row.dataset.name!)) return;
    if (e.shiftKey || e.metaKey || e.ctrlKey || adding) toggleIn(row.dataset.name!);
    else select(row.dataset.name!);
  });
  $("outliner").addEventListener("dblclick", (e) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>(".row");
    if (row) focusOn(row.dataset.name!);
  });

  function renderCount() {
    let objs = 0;
    content.traverse((o) => {
      if (o !== content) objs++;
    });
    $("count").textContent = objs ? String(objs) : "";
    let tris = 0;
    let meshes = 0;
    content.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      meshes++;
      const g = o.geometry as THREE.BufferGeometry;
      tris += (g.index ? g.index.count : g.getAttribute("position").count) / 3;
    });
    $("vp-stats").textContent = meshes ? `${meshes} ${meshes === 1 ? "peça" : "peças"} · ${Math.round(tris).toLocaleString("pt-BR")} triângulos` : "";
  }

  // Modos de visualização: troca o material só na janela; a cena de verdade não muda.
  type Shading = "material" | "solid" | "wire" | "xray";
  let shading: Shading = "material";
  const realMaterial = new WeakMap<THREE.Mesh, THREE.Material | THREE.Material[]>();
  const trash = createTrash(content, (o) => realMats(o));
  const shadingMats = {
    solid: new THREE.MeshStandardMaterial({ color: "#b8b8bd", roughness: 0.75, metalness: 0 }),
    wire: new THREE.MeshBasicMaterial({ color: "#c9c9ce", wireframe: true }),
    xray: new THREE.MeshStandardMaterial({ color: "#a9a9b0", roughness: 0.5, transparent: true, opacity: 0.3, depthWrite: false }),
  };
  function applyShading() {
    content.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      if (!realMaterial.has(o)) realMaterial.set(o, o.material);
      o.material = shading === "material" ? realMaterial.get(o)! : shadingMats[shading];
      o.castShadow = shading !== "wire" && shading !== "xray" && !o.userData.glow;
    });
    document.querySelectorAll<HTMLButtonElement>("[data-shading]").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.shading === shading)));
    if (shading === "material") uvPanel.sync();
  }
  // Peças iguais dividem o material; a escolhida ganha o seu, pra mostrar a cor enquanto a pessoa arrasta sem pintar as outras.
  function ownMaterial(o: THREE.Mesh) {
    const { smart, painted, pictures } = realMats(o)[0].userData;
    if (Array.isArray(o.material) || o.userData.ownMaterial || smart || painted || pictures) return;
    const mine = (realMaterial.get(o) as THREE.Material).clone();
    if (o.material === realMaterial.get(o)) o.material = mine;
    realMaterial.set(o, mine);
    o.userData.ownMaterial = true;
  }
  // O material de verdade da peça, mesmo com outro modo de visualização ligado.
  function realMats(o: THREE.Mesh): THREE.MeshStandardMaterial[] {
    const m = realMaterial.get(o) ?? o.material;
    return (Array.isArray(m) ? m : [m]) as THREE.MeshStandardMaterial[];
  }
  function setShading(m: Shading) {
    shading = m;
    applyShading();
    idle.changed();
  }
  document.querySelectorAll<HTMLButtonElement>("[data-shading]").forEach((b) => b.addEventListener("click", () => setShading(b.dataset.shading as Shading)));
  const shadingOrder: Shading[] = ["material", "solid", "wire", "xray"];

  // Propriedades
  function sourceTransform(o: THREE.Object3D): { position: Vec3; rotation: Vec3; scale: Vec3 } {
    const src = o.userData.source;
    if (src) return { position: src.position.map(r3), rotation: src.rotation.map(r3), scale: src.scale.map(r3) };
    return { position: vec(o.position), rotation: degs(o.rotation), scale: vec(o.scale) };
  }

  function numField(key: string, axis: string, value: number, step: number, cls = "") {
    return `<div class="num"><span class="ax ${cls}" data-scrub="${key}" data-step="${fieldStep(key, step)}">${axis}</span><input data-key="${key}" value="${r3(shown(key, value))}" inputmode="decimal" aria-label="${esc(key)}"></div>`;
  }

  function vecRow(label: string, key: string, v: Vec3, step: number) {
    return `<div class="prow"><span class="lbl">${label}${unitTag(`${key}.0`)}</span><div class="vec">${["x", "y", "z"].map((a, i) => numField(`${key}.${i}`, a.toUpperCase(), v[i], step, a)).join("")}</div></div>`;
  }

  function listNames(pred: (o: THREE.Object3D) => boolean, exclude?: THREE.Object3D) {
    const out: string[] = [];
    content.traverse((o) => {
      if (o === content || !pred(o)) return;
      if (exclude) {
        let p: THREE.Object3D | null = o;
        while (p) {
          if (p === exclude) return;
          p = p.parent;
        }
      }
      out.push(o.name);
    });
    return out;
  }

  const shapeFields: Record<string, [string, string, number][]> = {
    box: [["width", "Largura", 0.01], ["height", "Altura", 0.01], ["depth", "Profundidade", 0.01]],
    sphere: [["radius", "Raio", 0.01], ["segments", "Segmentos", 1]],
    cylinder: [["radiusTop", "Raio em cima", 0.01], ["radiusBottom", "Raio embaixo", 0.01], ["height", "Altura", 0.01], ["segments", "Segmentos", 1]],
    cone: [["radius", "Raio", 0.01], ["height", "Altura", 0.01], ["segments", "Segmentos", 1]],
    torus: [["radius", "Raio", 0.01], ["tube", "Tubo", 0.01], ["radialSegments", "Seg. do tubo", 1], ["tubularSegments", "Seg. do anel", 1]],
    capsule: [["radius", "Raio", 0.01], ["length", "Comprimento", 0.01], ["segments", "Segmentos", 1]],
    extrude: [["depth", "Espessura", 0.005], ["bevel", "Chanfro", 0.001]],
    lathe: [["segments", "Segmentos", 1]],
    text: [["size", "Altura da letra", 0.01], ["depth", "Espessura", 0.005], ["bevel", "Chanfro", 0.001], ["spacing", "Entre letras", 0.005], ["detail", "Curvas", 1]],
    curve: [["radius", "Grossura", 0.005], ["sides", "Lados", 1], ["steps", "Divisões", 1], ["twist", "Torção", 5]],
  };

  // Várias peças: a cor muda em todas.
  function manyPanel() {
    let color = "#bdbdc2";
    targets()[0]?.traverse((o) => {
      if (o instanceof THREE.Mesh) color = `#${realMats(o)[0].color.getHexString()}`;
    });
    return `<div class="sec"><div class="sec-title">${manyLabel()}</div><div class="prow"><span class="lbl">Cor de todas</span><input type="color" id="many-color" value="${color}" aria-label="Cor de todas as peças"></div></div>`;
  }
  function wireMany() {
    document.getElementById("many-color")?.addEventListener("change", (e) => {
      void run("paint_objects", { names: targets().map((o) => o.name), color: (e.target as HTMLInputElement).value });
    });
  }

  const rigCtx = { content, esc, run, toast, play: (n: string) => playClip(n), animate: (n: string) => animate(n), clips: () => clips.map((c) => c.name) };
  const shapeCtx = { content, esc, run, toast, select: (n: string) => select(n), record: (n: string, k: string, v: number) => (animPanel.active ? animPanel.shape(n, k, v) : null) };
  function renderProps() {
    const body = $("props");
    const o = obj(selected);
    if (!o) {
      body.innerHTML = (several() ? manyPanel() : "") + sceneInfo();
      wireMany();
      $("ptabs").innerHTML = "";
      uvPanel.showSeams(null);
      return;
    }
    const k = kindOf(o);
    const t = sourceTransform(o);
    const parts: string[] = [];
    parts.push(
      `<div class="obj-head"><span class="ic">${icon(k.icon, 16)}</span><input id="p-name" value="${esc(o.name)}" aria-label="Nome"><span class="obj-kind">${k.label}</span></div>`,
    );
    if (isLight(o)) parts.push(lightPanel(o, isNight()));
    parts.push(`<div data-ptab="object"><div class="sec"><div class="sec-title">Transformação</div>${vecRow("Posição", "position", t.position, 0.01)}${vecRow("Rotação", "rotation", t.rotation, 1)}${vecRow("Escala", "scale", t.scale, 0.01)}`);
    if (isSkinned(o)) parts.push(`<p class="note">${isSoft(o) ? "Dobra junto com o esqueleto" : `Presa no osso ${esc(o.userData.bone)}`}: na área 3D, mova o osso. Aqui você edita a peça.</p>`);
    parts.push(`</div></div>`);

    const spec = o.userData.spec as Record<string, unknown> | undefined;
    const editing = edit.active && o.name === edit.name;
    if (editing) parts.push(edit.panelHtml());
    else if (spec) {
      const fields = shapeFields[spec.type as string] ?? [];
      const rows = fields
        .map(([key, label, step]) => `<div class="prow"><span class="lbl">${label}${unitTag(`spec.${key}`)}</span><div class="single">${numField(`spec.${key}`, "", Number(spec[key]), step)}</div></div>`)
        .join("");
      const pts = Array.isArray(spec.points) && spec.type !== "curve" ? `<p class="note">Contorno com ${(spec.points as unknown[]).length} pontos. Peça ao Claude pra redesenhar.</p>` : "";
      parts.push(`<div data-ptab="mesh"><div class="sec"><div class="sec-title">Forma</div>${rows}${pts}${flatBox(o)}</div></div>`);
    }
    if (o instanceof THREE.Mesh && !editing) parts.push(modifiersHtml(o));
    if (!editing) parts.push(curve.html(o, esc), textHtml(o, esc));
    if (o instanceof THREE.Mesh && !editing) parts.push(meshSection(o, Boolean(spec)));

    if (o instanceof THREE.Mesh) {
      const m = realMats(o)[0];
      // Pintada à mão, a cor do material vai na imagem: os campos mostram a cor de baixo.
      const look = (m.userData?.painted as { color: string; metalness: number; roughness: number } | undefined) ?? { color: `#${m.color.getHexString()}`, metalness: m.metalness, roughness: m.roughness };
      const hex = look.color;
      // Com material inteligente, cor, metal e rugosidade vêm da receita: estes campos não fariam nada.
      const plain =
        `<div class="prow"><span class="lbl">Cor</span><div class="color-row"><input type="color" id="p-color" value="${hex}" aria-label="Cor"><input class="hex" id="p-hex" value="${hex}" aria-label="Cor em hex"></div></div>` +
        `<div class="prow"><span class="lbl">Metal</span><div class="slider"><input type="range" id="p-metal" min="0" max="1" step="0.01" value="${look.metalness}"><output>${look.metalness.toFixed(2)}</output></div></div>` +
        `<div class="prow"><span class="lbl">Rugosidade</span><div class="slider"><input type="range" id="p-rough" min="0" max="1" step="0.01" value="${look.roughness}"><output>${look.roughness.toFixed(2)}</output></div></div>`;
      parts.push(
        `<div data-ptab="material">` +
          (m.userData?.smart ? "" : `<div class="sec"><div class="sec-title">Material</div>${plain}</div>`) +
          `<div class="sec"><div class="sec-title">${m.userData?.smart ? "Material" : "Textura"}</div>` +
          textureRows(m) +
          `</div></div>`,
      );
    }
    parts.push(imageHtml(o, (m) => realMats(m)[0]));
    parts.push(uvPanel.html(o));
    parts.push(detailPanel.html(o));
    parts.push(rigHtml(o, rigCtx));
    parts.push(shapesHtml(o, shapeCtx));

    if (o instanceof THREE.Mesh) parts.push(cut.html());
    parts.push(mirrorHtml(o));
    parts.push(game.html(o));
    const currentParent = (o.userData.source?.parent as string | undefined) ?? (o.parent === content ? "" : o.parent?.name ?? "");
    const parents = listNames((x) => !(x instanceof THREE.Mesh) || x === o.parent, o);
    parts.push(
      `<div data-ptab="object" data-tail><div class="sec"><div class="sec-title">Hierarquia</div><div class="prow"><span class="lbl">Pai</span><select class="sel" id="p-parent"><option value="">Cena</option>${parents
        .map((p) => `<option ${p === currentParent ? "selected" : ""}>${esc(p)}</option>`)
        .join("")}</select></div></div>`,
    );
    parts.push(
      `<div class="actions"><button class="btn" id="p-dup">${icon("copy", 14)}Duplicar<kbd>${keys("⇧D")}</kbd></button><button class="btn danger" id="p-del">${icon("trash", 14)}Apagar<kbd>X</kbd></button></div></div>`,
    );
    body.innerHTML = parts.join("");
    renderPtabs();
    wireProps(o);
    images.wire(o, renderProps);
    uvPanel.wire(o);
    detailPanel.wire(o);
    uvPanel.showSeams(editing ? o : null);
    if (isLight(o)) wireLightPanel(o, run);
    if (editing) edit.wirePanel(body);
    else {
      wireMesh(o);
      if (o instanceof THREE.Mesh) wireModifiers(o, { run, look: () => realMats(o)[0], unit: () => prefs.unit, redraw: renderProps });
    }
    curve.wire(o);
    wireText(o, run);
  }

  // Abas de propriedades: a escolha fica entre seleções, como no Blender.
  let ptab = "object";
  const ptabInfo: Record<string, [string, string]> = {
    object: ["Objeto", "box"],
    mesh: ["Malha", "mesh"],
    material: ["Material", "material"],
    rig: ["Esqueleto", "bone"],
    face: ["Expressões", "face"],
  };
  function renderPtabs() {
    const body = $("props");
    const present = [...new Set([...body.querySelectorAll<HTMLElement>("[data-ptab]")].map((el) => el.dataset.ptab!))];
    if (!present.includes(ptab)) ptab = "object";
    $("ptabs").innerHTML = present
      .map((t) => `<button role="tab" data-ptabbtn="${t}" aria-selected="${t === ptab}" aria-label="${ptabInfo[t][0]}" data-tip="${ptabInfo[t][0]}">${icon(ptabInfo[t][1], 14)}</button>`)
      .join("");
    body.querySelectorAll<HTMLElement>("[data-ptab]").forEach((el) => (el.hidden = el.dataset.ptab !== ptab));
  }
  $("ptabs").addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-ptabbtn]");
    if (!b) return;
    ptab = b.dataset.ptabbtn!;
    renderPtabs();
  });

  function flatBox(o: THREE.Object3D) {
    return `<label class="check"><input type="checkbox" id="p-flat" ${o.userData.flat ? "checked" : ""}> Facetado (low-poly)</label>`;
  }

  // Aba Malha: polígonos e as ferramentas de edição, com os mesmos parâmetros que a IA usa.
  function meshSection(o: THREE.Mesh, hasSpec: boolean) {
    const g = o.geometry as THREE.BufferGeometry;
    const tris = Math.round((g.index ? g.index.count : g.getAttribute("position").count) / 3);
    const edited = o.userData.shape === "mesh";
    const field = (id: string, label: string, value: number, step: number, min = "") =>
      `<label>${label}<input type="number" id="${id}" value="${value}" step="${step}" ${min ? `min="${min}"` : ""}></label>`;
    // Comprimento: o campo lembra em que unidade foi desenhado, porque ela pode mudar com ele aberto.
    const lenField = (id: string, key: string, label: string, value: number, step: number) =>
      `<label><span>${label}${unitTag(key)}</span><input type="number" id="${id}" data-len="${key}" data-unit="${prefs.unit}" value="${shown(key, value)}" step="${shown(key, step)}"></label>`;
    return (
      `<div data-ptab="mesh"><div class="sec"><div class="sec-title">Polígonos</div>` +
      `<div class="stat-line"><span>${o.userData.modSource ? "Com os modificadores" : edited ? "Malha editada" : "Forma original"}</span><b>${tris.toLocaleString("pt-BR")} triângulos</b></div>` +
      (hasSpec ? "" : flatBox(o)) +
      `</div><div class="sec"><div class="sec-title">Subdividir</div>` +
      `<div class="op"><div class="fields"><label>Níveis<select id="m-sub-levels"><option>1</option><option>2</option><option>3</option></select></label>` +
      `<label>Jeito<select id="m-sub-smooth"><option value="1">Arredondar</option><option value="0">Manter forma</option></select></label></div>` +
      `<button class="btn" id="m-sub">${icon("subdivide", 14)}Aplicar</button></div>` +
      `</div><div class="sec"><div class="sec-title">Extrudar</div>` +
      `<div class="op"><div class="fields"><label class="wide">Faces<select id="m-ex-dir">` +
      [["0,1,0", "De cima"], ["0,-1,0", "De baixo"], ["0,0,1", "Da frente"], ["0,0,-1", "De trás"], ["1,0,0", "Da direita"], ["-1,0,0", "Da esquerda"]]
        .map(([v, l]) => `<option value="${v}">${l}</option>`)
        .join("") +
      `</select></label>${lenField("m-ex-dist", "mesh.distance", "Distância", 0.1, 0.01)}${field("m-ex-inset", "Tampa", 1, 0.05, "0.01")}</div>` +
      `<button class="btn" id="m-ex">${icon("extrudeUp", 14)}Aplicar</button></div>` +
      `<p class="note">Distância negativa afunda. Tampa menor que 1 encolhe antes (botão, janela, buraco).</p>` +
      `</div><div class="sec"><div class="sec-title">Relevo</div>` +
      `<div class="op"><div class="fields">${lenField("m-det-amount", "mesh.amount", "Altura", 0.04, 0.01)}${field("m-det-freq", "Ondas/m", 3, 0.5)}${field("m-det-seed", "Semente", 1, 1)}</div>` +
      `<button class="btn" id="m-det">${icon("wave", 14)}Aplicar</button></div>` +
      `<p class="note">Precisa de polígonos: subdivida antes.</p>` +
      `</div><div class="sec"><div class="sec-title">Ajustes</div>` +
      `<div class="op"><div class="fields">${field("m-smooth-it", "Passadas", 3, 1, "1")}</div><button class="btn" id="m-smooth">${icon("smooth", 14)}Alisar</button></div>` +
      `<div class="op"><div class="fields">${field("m-simp-ratio", "Fica (0 a 1)", 0.5, 0.05, "0.02")}</div><button class="btn" id="m-simp">${icon("simplify", 14)}Simplificar</button></div>` +
      `</div></div>`
    );
  }

  const meters = (el: HTMLInputElement) => stored(el.dataset.len!, Number(el.value || el.defaultValue), el.dataset.unit as Unit);

  // Trocar a unidade redesenha o painel sem perder o que já foi digitado na aba Malha.
  function unitChanged() {
    const typed = [...document.querySelectorAll<HTMLInputElement | HTMLSelectElement>("#props .op [id^='m-']")]
      .filter((el) => el.value !== "")
      .map((el) => ({ id: el.id, value: el instanceof HTMLInputElement && el.dataset.len ? meters(el) : el.value }));
    renderProps();
    for (const { id, value } of typed) {
      const el = document.getElementById(id) as HTMLInputElement | HTMLSelectElement | null;
      if (el) el.value = String(typeof value === "number" ? shown(el.dataset.len!, value) : value);
    }
  }

  function wireMesh(o: THREE.Object3D) {
    const val = (id: string) => {
      const el = $(id) as HTMLInputElement;
      return el.dataset.len ? meters(el) : Number(el.value);
    };
    const on = (id: string, fn: () => Promise<unknown>) => document.getElementById(id)?.addEventListener("click", () => void fn());
    on("m-sub", () => run("subdivide", { name: o.name, levels: val("m-sub-levels"), smooth: $<HTMLSelectElement>("m-sub-smooth").value === "1" }));
    on("m-ex", () =>
      run("extrude_faces", {
        name: o.name,
        direction: $<HTMLSelectElement>("m-ex-dir").value.split(",").map(Number),
        distance: val("m-ex-dist"),
        inset: val("m-ex-inset"),
      }),
    );
    on("m-det", () => run("add_detail", { name: o.name, amount: val("m-det-amount"), frequency: val("m-det-freq"), seed: Math.round(val("m-det-seed")) }));
    on("m-smooth", () => run("smooth_mesh", { name: o.name, iterations: Math.round(val("m-smooth-it")) }));
    on("m-simp", () => run("simplify_mesh", { name: o.name, ratio: val("m-simp-ratio") }));
  }

  const textureNames: Record<string, string> = {
    wood: "Madeira",
    planks: "Tábuas",
    stone: "Pedra",
    brick: "Tijolo",
    metal: "Metal",
    grass: "Grama",
    dirt: "Terra",
    sand: "Areia",
    fabric: "Tecido",
    tiles: "Azulejo",
    checker: "Xadrez",
    noise: "Ruído",
  };

  function textureRows(m: THREE.MeshStandardMaterial) {
    // Material inteligente: as camadas trazem uma textura de detalhe que não é escolha da pessoa.
    const smart = m.userData?.smart as SmartSpec | undefined;
    const preset = smart && smartPresets[smart.preset];
    const smartOptions = `<option value="none">Nenhum</option>${smartKinds.map((k) => `<option value="${k}" ${smart?.preset === k ? "selected" : ""}>${smartPresets[k].label}</option>`).join("")}`;
    let smartRows = `<div class="prow"><span class="lbl">Inteligente</span><select class="sel" id="p-smart">${smartOptions}</select></div>`;
    if (smart && preset) {
      const slider = (id: string, label: string, v: number) =>
        `<div class="prow"><span class="lbl">${label}</span><div class="slider"><input type="range" id="${id}" min="0" max="1" step="0.05" value="${v}"><output>${v.toFixed(2)}</output></div></div>`;
      smartRows +=
        `<div class="prow"><span class="lbl">Cores</span><div class="color-row"><input type="color" id="p-smart-c1" value="${smart.color ?? preset.base.color}" aria-label="Cor da base"><input type="color" id="p-smart-c2" value="${smart.accent ?? preset.top.color}" aria-label="Cor de ${esc(preset.topLabel.toLowerCase())}"></div></div>` +
        slider("p-smart-wear", "Desgaste", smart.wear) +
        slider("p-smart-dirt", "Sujeira", smart.dirt) +
        slider("p-smart-top", preset.topLabel, smart.top) +
        `<div class="prow"><span class="lbl">Semente</span><div class="single"><div class="num"><input type="number" id="p-smart-seed" value="${smart.seed}" step="1" aria-label="Semente das manchas"></div></div></div>` +
        `<div class="prow"><span class="lbl">Imagem</span><select class="sel" id="p-smart-res">${[0, 512, 1024, 2048].map((r) => `<option value="${r}" ${(smart.resolution ?? 0) === r ? "selected" : ""}>${r ? `${r} px` : "Automática"}</option>`).join("")}</select></div>` +
        `<p class="note">Desgaste nas quinas, sujeira nos cantos e ${esc(preset.topLabel.toLowerCase())} no que olha pra cima, tirados da forma da peça.</p>`;
      return smartRows + `<div class="prow"><span class="lbl">Textura</span><select class="sel" id="p-tex"><option value="none" selected>Nenhuma</option>${textureKinds.map((k) => `<option value="${k}">${textureNames[k] ?? k}</option>`).join("")}</select></div>`;
    }
    const tex = m.userData?.texture as { kind: string; color: string; color2: string; scale: number; bump: number } | undefined;
    const picture = m.userData?.pictures ? `<option value="picture" selected>Imagem</option>` : "";
    const options = `${picture}<option value="none">Nenhuma</option>${textureKinds.map((k) => `<option value="${k}" ${tex?.kind === k ? "selected" : ""}>${textureNames[k] ?? k}</option>`).join("")}`;
    let rows = `<div class="prow"><span class="lbl">Textura</span><select class="sel" id="p-tex">${options}</select></div>`;
    if (tex) {
      rows +=
        `<div class="prow"><span class="lbl">Cores</span><div class="color-row"><input type="color" id="p-tex-c1" value="${tex.color}" aria-label="Cor clara"><input type="color" id="p-tex-c2" value="${tex.color2}" aria-label="Cor escura"></div></div>` +
        `<div class="prow"><span class="lbl">Escala${unitTag("tex.scale")}</span><div class="single">${numField("tex.scale", "", tex.scale, 0.05)}</div></div>` +
        `<div class="prow"><span class="lbl">Relevo</span><div class="slider"><input type="range" id="p-tex-bump" min="0" max="3" step="0.05" value="${tex.bump}"><output>${tex.bump.toFixed(2)}</output></div></div>`;
    }
    return smartRows + rows;
  }

  function sceneInfo() {
    let meshes = 0;
    let groups = 0;
    let boneCount = 0;
    let verts = 0;
    let lights = 0;
    content.traverse((o) => {
      if (o === content) return;
      if (isLight(o)) lights++;
      else if (o instanceof THREE.Bone) boneCount++;
      else if (o instanceof THREE.Mesh) {
        meshes++;
        verts += o.geometry.getAttribute("position").count;
      } else groups++;
    });
    const box = new THREE.Box3().setFromObject(content);
    const cm = prefs.unit === "cm";
    const size = box.isEmpty() ? "0 × 0 × 0" : vec(box.getSize(new THREE.Vector3())).map((n) => (cm ? n * 100 : n).toFixed(cm ? 0 : 2)).join(" × ");
    return (
      `<div class="scene-info"><dl>` +
      `<dt>Peças</dt><dd>${meshes}</dd><dt>Grupos</dt><dd>${groups}</dd><dt>Ossos</dt><dd>${boneCount}</dd>${lights ? `<dt>Luzes</dt><dd>${lights}</dd>` : ""}<dt>Animações</dt><dd>${clips.length}</dd>` +
      `<dt>Vértices</dt><dd>${verts.toLocaleString("pt-BR")}</dd><dt>Tamanho (${prefs.unit})</dt><dd>${size}</dd></dl>` +
      nightBox(isNight()) +
      `<div class="sec-title">Atalhos</div><div class="shortcuts">` +
      `<kbd>${keys("⇧A")}</kbd><span>Adicionar</span><kbd>Tab</kbd><span>Modo de edição</span><kbd>G R S</kbd><span>Mover, girar, escalar</span><kbd>${keys("⇧D")}</kbd><span>Duplicar</span>` +
      `<kbd>X</kbd><span>Apagar</span><kbd>F</kbd><span>Enquadrar</span><kbd>1 3 7 0</kbd><span>Frente, lado, cima, diagonal</span>` +
      `<kbd>${keys("⌘Z")}</kbd><span>Desfazer</span><kbd>Espaço</kbd><span>Tocar animação</span></div></div>`
    );
  }

  const setNight = (night: boolean) => void run("set_ambient", { night });
  $("props").addEventListener("change", (e) => {
    const el = e.target as HTMLInputElement;
    if (el.matches("[data-night]")) setNight(el.checked);
  });

  // Atualiza só os números quando o gizmo mexe, sem refazer o painel inteiro.
  function renderPropsValues() {
    const o = obj(selected);
    if (!o) return;
    const t = sourceTransform(o);
    document.querySelectorAll<HTMLInputElement>("#props input[data-key]").forEach((inp) => {
      const [group, idx] = inp.dataset.key!.split(".");
      if (group in t && document.activeElement !== inp) inp.value = String(r3(shown(inp.dataset.key!, t[group as keyof typeof t][Number(idx)])));
    });
  }

  function commitField(o: THREE.Object3D, key: string, input: number) {
    const value = stored(key, input);
    const [group, sub] = key.split(".");
    if (group === "spec") return run("update_shape", { name: o.name, changes: { [sub]: value } });
    if (group === "tex") return setTex(o, { [sub]: value });
    const t = sourceTransform(o);
    const v = [...t[group as keyof typeof t]] as Vec3;
    v[Number(sub)] = value;
    return run("update_object", { name: o.name, [group]: v });
  }

  function wireProps(o: THREE.Object3D) {
    const body = $("props");
    const name = $<HTMLInputElement>("p-name");
    const rename = () => {
      const v = name.value.trim();
      if (v && v !== o.name) {
        void run("update_object", { name: o.name, newName: v }).then((r) => r && select(v));
      }
    };
    name.addEventListener("keydown", (e) => {
      if (e.key === "Enter") name.blur();
      if (e.key === "Escape") {
        name.value = o.name;
        name.blur();
      }
    });
    name.addEventListener("blur", rename);

    body.querySelectorAll<HTMLInputElement>("input[data-key]").forEach((inp) => {
      const original = inp.value;
      inp.addEventListener("keydown", (e) => {
        if (e.key === "Enter") inp.blur();
        if (e.key === "Escape") {
          inp.value = original;
          inp.blur();
        }
      });
      inp.addEventListener("change", () => {
        let value = NaN;
        try {
          value = calc(inp.value);
        } catch {
          // Texto que não é conta volta ao valor anterior.
        }
        if (Number.isFinite(value)) void commitField(o, inp.dataset.key!, value);
        else inp.value = original;
      });
    });

    // Arrastar a letra do eixo muda o número, como no Blender.
    body.querySelectorAll<HTMLElement>("[data-scrub]").forEach((handle) => {
      handle.addEventListener("pointerdown", (e) => {
        const inp = handle.parentElement!.querySelector("input")!;
        const start = Number(inp.value);
        const step = Number(handle.dataset.step);
        const x0 = e.clientX;
        handle.setPointerCapture(e.pointerId);
        const move = (ev: PointerEvent) => {
          const fine = ev.shiftKey ? 0.1 : 1;
          const v = start + Math.round(((ev.clientX - x0) / 4) * fine) * step;
          inp.value = String(r3(step >= 1 && !isLength(inp.dataset.key!) ? Math.round(v) : v));
        };
        const up = () => {
          handle.removeEventListener("pointermove", move);
          handle.removeEventListener("pointerup", up);
          if (Number(inp.value) !== start) void commitField(o, inp.dataset.key!, Number(inp.value));
        };
        handle.addEventListener("pointermove", move);
        handle.addEventListener("pointerup", up);
      });
    });

    const flat = document.getElementById("p-flat") as HTMLInputElement | null;
    flat?.addEventListener("change", () => void run("update_shape", { name: o.name, flat: flat.checked }));

    const color = document.getElementById("p-color") as HTMLInputElement | null;
    const hex = document.getElementById("p-hex") as HTMLInputElement | null;
    if (color && hex && o instanceof THREE.Mesh) {
      const mats = realMats(o);
      color.addEventListener("input", () => {
        hex.value = color.value;
        mats.forEach((m) => m.color.set(color.value));
      });
      color.addEventListener("change", () => void run("update_object", { name: o.name, color: color.value }));
      hex.addEventListener("change", () => {
        if (/^#?[0-9a-f]{6}$/i.test(hex.value)) void run("update_object", { name: o.name, color: hex.value.startsWith("#") ? hex.value : `#${hex.value}` });
        else hex.value = color.value;
      });
      for (const [id, key] of [["p-metal", "metalness"], ["p-rough", "roughness"]] as const) {
        const range = $<HTMLInputElement>(id);
        const out = range.nextElementSibling as HTMLOutputElement;
        range.addEventListener("input", () => {
          out.textContent = Number(range.value).toFixed(2);
          mats.forEach((m) => (m[key] = Number(range.value)));
        });
        range.addEventListener("change", () => void run("update_object", { name: o.name, [key]: Number(range.value) }));
      }
    }

    const texSel = document.getElementById("p-tex") as HTMLSelectElement | null;
    texSel?.addEventListener("change", () => void run("set_texture", { name: o.name, kind: texSel.value }));
    for (const [id, key] of [["p-tex-c1", "color"], ["p-tex-c2", "color2"]] as const) {
      const el = document.getElementById(id) as HTMLInputElement | null;
      el?.addEventListener("change", () => void setTex(o, { [key]: el.value }));
    }
    const bump = document.getElementById("p-tex-bump") as HTMLInputElement | null;
    bump?.addEventListener("input", () => ((bump.nextElementSibling as HTMLOutputElement).textContent = Number(bump.value).toFixed(2)));
    bump?.addEventListener("change", () => void setTex(o, { bump: Number(bump.value) }));

    const smartSel = document.getElementById("p-smart") as HTMLSelectElement | null;
    smartSel?.addEventListener("change", () => void run("set_smart_material", { name: o.name, preset: smartSel.value }));
    for (const [id, key] of [["p-smart-c1", "color"], ["p-smart-c2", "accent"]] as const) {
      const el = document.getElementById(id) as HTMLInputElement | null;
      el?.addEventListener("change", () => void setSmartMat(o, { [key]: el.value }));
    }
    for (const key of ["wear", "dirt", "top"] as const) {
      const range = document.getElementById(`p-smart-${key}`) as HTMLInputElement | null;
      range?.addEventListener("input", () => ((range.nextElementSibling as HTMLOutputElement).textContent = Number(range.value).toFixed(2)));
      range?.addEventListener("change", () => void setSmartMat(o, { [key]: Number(range.value) }));
    }
    const seed = document.getElementById("p-smart-seed") as HTMLInputElement | null;
    seed?.addEventListener("change", () => {
      const v = Math.round(Number(seed.value));
      if (Number.isFinite(v)) void setSmartMat(o, { seed: v });
    });

    const res = document.getElementById("p-smart-res") as HTMLSelectElement | null;
    res?.addEventListener("change", () => void setSmartMat(o, { resolution: Number(res.value) || undefined }));

    wireRig(o, rigCtx);
    wireShapes(o, shapeCtx);

    const parent = $<HTMLSelectElement>("p-parent");
    parent.addEventListener("change", () => void run("update_object", { name: o.name, parent: parent.value }));

    wireMirror(o, run, select, toast);
    game.wire(o);
    if (o instanceof THREE.Mesh) cut.wire(o.name);
    $("p-dup").addEventListener("click", duplicate);
    $("p-del").addEventListener("click", remove);
  }

  // Muda um campo da textura mantendo os outros (set_texture recebe a receita inteira).
  function setTex(o: THREE.Object3D, change: Record<string, unknown>) {
    const mesh = o as THREE.Mesh;
    const m = realMats(mesh)[0];
    const tex = m.userData?.texture;
    if (!tex) return Promise.resolve(null);
    return run("set_texture", { name: o.name, kind: tex.kind, color: tex.color, color2: tex.color2, scale: tex.scale, bump: tex.bump, seed: tex.seed, ...change });
  }

  // O mesmo pro material inteligente: manda a receita inteira com o campo mudado.
  function setSmartMat(o: THREE.Object3D, change: Partial<SmartSpec>) {
    const smart = realMats(o as THREE.Mesh)[0].userData?.smart as SmartSpec | undefined;
    if (!smart) return Promise.resolve(null);
    return run("set_smart_material", { name: o.name, ...smart, ...change });
  }

  async function duplicate() {
    if (several()) {
      const copy = createdName(await run("duplicate_objects", { names: all ? undefined : many }));
      if (!copy) return;
      select(copy);
      return toast(`Cópia criada ao lado: ${copy}`);
    }
    if (!selected) return;
    const res = await run("duplicate_object", { name: selected });
    const n = createdName(res);
    if (n) {
      select(n);
      setTool("translate");
      toast(`Cópia criada: ${n}`);
    }
  }

  async function remove() {
    if (all) {
      if (await run("clear_scene")) toast("Tudo apagado. ⌘Z traz de volta.");
      return;
    }
    if (many.length) {
      if (await run("delete_objects", { names: many })) toast("Apagados. ⌘Z traz de volta.");
      return;
    }
    if (!selected) return;
    const name = selected;
    if (await run("delete_object", { name })) toast(`${name} apagado. ⌘Z desfaz.`);
  }

  // Menu Adicionar
  const shapes: { label: string; icon: string; shape: Record<string, unknown>; lift: number; rotation?: Vec3 }[] = [
    { label: "Caixa", icon: "box", shape: { type: "box" }, lift: 0.5 },
    { label: "Esfera", icon: "sphere", shape: { type: "sphere" }, lift: 0.5 },
    { label: "Cilindro", icon: "cylinder", shape: { type: "cylinder" }, lift: 0.5 },
    { label: "Cone", icon: "cone", shape: { type: "cone" }, lift: 0.5 },
    { label: "Rosca", icon: "torus", shape: { type: "torus" }, lift: 0.15, rotation: [90, 0, 0] },
    { label: "Cápsula", icon: "capsule", shape: { type: "capsule" }, lift: 0.5 },
    { label: "Torno (vaso)", icon: "lathe", shape: { type: "lathe", points: [[0, 0], [0.3, 0.05], [0.35, 0.4], [0.18, 0.75], [0.22, 0.9]] }, lift: 0 },
    { label: "Curva (cabo, trilho)", icon: "curve", shape: { type: "curve", points: [[-0.8, 0, 0], [-0.3, 0.5, 0], [0.3, 0.1, 0], [0.8, 0.6, 0]], radius: 0.05, sides: 12, ends: "round" }, lift: 0.1 },
    { label: "Texto", icon: "text", shape: { type: "text", text: "Texto" }, lift: 0 },
  ];

  function selectedGroupOrBone(): THREE.Object3D | null {
    const o = obj(selected);
    return o && !(o instanceof THREE.Mesh) ? o : null;
  }

  async function addShape(i: number) {
    const s = shapes[i];
    const parent = selectedGroupOrBone();
    const res = await run("add_shape", {
      shape: s.shape,
      color: "#bdbdc2",
      roughness: 0.6,
      position: [0, s.lift, 0],
      rotation: s.rotation,
      parent: parent && !(parent instanceof THREE.Bone) ? parent.name : undefined,
    });
    const n = createdName(res);
    if (n) select(n);
  }

  async function addGroup() {
    const parent = selectedGroupOrBone();
    const n = createdName(await run("add_group", { parent: parent && !(parent instanceof THREE.Bone) ? parent.name : undefined }));
    if (n) select(n);
  }

  async function addBone() {
    const parent = selectedGroupOrBone();
    const isBone = parent instanceof THREE.Bone;
    const n = createdName(await run("add_bone", { parent: parent?.name, position: isBone ? [0, 0.3, 0] : [0, 1, 0] }));
    if (n) select(n);
  }

  async function addLight(type: string) {
    const o = obj(selected);
    const box = o ? boxOf(o) : null;
    const at = box ? box.getCenter(new THREE.Vector3()).setY(box.max.y + 0.6) : orbit.target.clone().setY(Math.max(orbit.target.y, 0) + 1.5);
    const n = createdName(await run("add_light", { type, position: vec(at) }));
    if (!n) return;
    select(n);
    if (!isNight()) toast("Luz criada. Marque Noite, no painel ao lado, pra ver melhor o efeito.");
  }

  const menu = $("add-menu");
  menu.innerHTML =
    `<div class="grp">Formas</div>` +
    shapes.map((s, i) => `<button role="menuitem" data-add="${i}"><span class="ic">${icon(s.icon, 15)}</span>${s.label}</button>`).join("") +
    `<div class="grp">Luz</div>` +
    [["point", "Ponto de luz", "tocha, lâmpada"], ["spot", "Foco", "aponta pra um lado"], ["sun", "Sol", "ilumina tudo"]]
      .map(([t, label, hint]) => `<button role="menuitem" data-add="light:${t}"><span class="ic">${icon(lightInfo[t as keyof typeof lightInfo].icon, 15)}</span>${label}<span class="hint">${hint}</span></button>`)
      .join("") +
    `<div class="grp">Estrutura</div>` +
    `<button role="menuitem" data-add="group"><span class="ic">${icon("group", 15)}</span>Grupo<span class="hint">junta peças</span></button>` +
    `<button role="menuitem" data-add="bone"><span class="ic">${icon("bone", 15)}</span>Osso<span class="hint">pra animar</span></button>` +
    `<div class="msep"></div>` +
    `<button role="menuitem" data-add="library"><span class="ic">${icon("library", 15)}</span>Modelos prontos<span class="hint">biblioteca</span></button>` +
    `<button role="menuitem" data-add="scatter"><span class="ic">${icon("scatter", 15)}</span>Espalhar<span class="hint">vários de uma vez</span></button>`;

  function openMenu(x: number, y: number) {
    menu.hidden = false;
    const r = menu.getBoundingClientRect();
    menu.style.left = `${Math.min(x, innerWidth - r.width - 8)}px`;
    menu.style.top = `${Math.min(y, innerHeight - r.height - 8)}px`;
    $("btn-add").setAttribute("aria-expanded", "true");
    menu.querySelector<HTMLButtonElement>("button")?.focus();
  }
  function closeMenu() {
    menu.hidden = true;
    $("btn-add").setAttribute("aria-expanded", "false");
  }

  menu.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-add]");
    if (!b) return;
    closeMenu();
    const what = b.dataset.add!;
    if (what === "library") openLibrary();
    else if (what === "scatter") scatterPanel.open();
    else if (what.startsWith("light:")) void addLight(what.slice(6));
    else if (what === "group") void addGroup();
    else if (what === "bone") void addBone();
    else void addShape(Number(what));
  });
  menu.addEventListener("keydown", (e) => {
    const items = [...menu.querySelectorAll<HTMLButtonElement>("button")];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "ArrowDown") items[(i + 1) % items.length].focus();
    if (e.key === "ArrowUp") items[(i - 1 + items.length) % items.length].focus();
  });
  document.addEventListener("pointerdown", (e) => {
    if (!menu.hidden && !menu.contains(e.target as Node) && e.target !== $("btn-add")) closeMenu();
    const pop = $("conn-pop");
    if (!pop.hidden && !pop.contains(e.target as Node) && !$("conn").contains(e.target as Node)) pop.hidden = true;
  });

  // Biblioteca de modelos prontos (as receitas ficam no app; aqui só a lista)
  const library: [string, string, string][] = [
    ["tree", "Árvore", "tree"],
    ["pine", "Pinheiro", "pine"],
    ["bush", "Arbusto", "bush"],
    ["rock", "Pedra", "rock"],
    ["mushroom", "Cogumelo", "mushroom"],
    ["terrain", "Terreno", "terrain"],
    ["house", "Casa", "house"],
    ["fence", "Cerca", "fence"],
    ["torch", "Tocha", "torch"],
    ["crate", "Caixote", "crate"],
    ["barrel", "Barril", "barrel"],
    ["chest", "Baú", "chest"],
    ["sword", "Espada", "sword"],
    ["shield", "Escudo", "shield"],
    ["character", "Boneco simples", "character"],
  ];
  $("library").innerHTML =
    `<button class="btn lib-import" id="lib-import">${icon("upload", 15)}Trazer modelo…</button>` +
    `<p class="lib-note">Abre um .glb, .fbx, .obj, .stl, .ply, .dae ou .gltf do seu computador. Também dá pra arrastar o arquivo pra cá.</p>` +
    `<button class="btn lib-scatter" id="lib-scatter">${icon("scatter", 15)}Espalhar vários de uma vez</button>` +
    `<p class="lib-note">Ou escolha um destes. São peças normais, dá pra editar depois, e variam a cada vez.</p>` +
    library.map(([kind, label, ic]) => `<button class="lib-item" data-prefab="${kind}"><span class="ic">${icon(ic, 22)}</span>${label}</button>`).join("") +
    personForm();
  let prefabSeed = Math.floor(Math.random() * 1000);
  $("library").addEventListener("click", async (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-prefab]");
    if (b) await addFromLibrary(b.dataset.prefab!);
  });
  wirePerson((look) => void addFromLibrary("person", { look }));
  async function addFromLibrary(kind: string, extra: Record<string, unknown> = {}) {
    const parent = selectedGroupOrBone();
    const res = await run("add_prefab", {
      kind,
      ...extra,
      position: [r3(orbit.target.x), 0, r3(orbit.target.z)],
      seed: prefabSeed++,
      parent: parent && !(parent instanceof THREE.Bone) ? parent.name : undefined,
    });
    const n = createdName(res);
    if (n) select(n);
  }
  const scatterPanel = createScatterPanel({ content, library, run, created: createdName, selected: () => obj(selected), select, look: (n) => focusOn(n), toast });
  $("lib-scatter").addEventListener("click", () => scatterPanel.open());
  const game = createGamePanel({
    content,
    world,
    run,
    selected: () => obj(selected),
    select,
    look: (n) => focusOn(n),
    toast,
    redraw: () => idle.changed(),
    opening: () => (scatterPanel.close(), fit.close()),
  });
  const fit = createFitPanel({
    content,
    run,
    selected: () => obj(selected),
    select,
    look: lookAll,
    clips: () => clips.map((c) => c.name),
    pose: (name, t) => {
      clipSel.value = name;
      setClip(name, t);
    },
    toast,
    opening: () => (scatterPanel.close(), game.close()),
  });
  $("btn-fit").addEventListener("click", () => (fit.isOpen ? fit.close() : fit.open()));
  $("btn-weight").addEventListener("click", () => (game.isOpen ? game.close() : game.open()));
  const importer = createImport({
    image: images.drop,
    run,
    toast,
    spot: () => [r3(orbit.target.x), 0, r3(orbit.target.z)],
    created: (res) => {
      const n = createdName(res);
      if (!n) return;
      select(n);
      focusOn(n);
    },
  });
  $("lib-import").addEventListener("click", () => void importer.choose());
  window.creator.onImport(() => void importer.choose());

  function openLibrary() {
    document.querySelector<HTMLButtonElement>('.tabs [data-tab="library"]')!.click();
  }

  // Barra de menus: cada item chama as mesmas ações dos botões e atalhos.
  interface Item {
    label?: string;
    key?: string;
    icon?: string;
    run?: () => void;
    enabled?: () => boolean;
    checked?: () => boolean;
    sep?: true;
  }
  const meshSel = () => {
    const o = obj(selected);
    return o instanceof THREE.Mesh ? o : null;
  };
  const hasSel = () => several() || Boolean(obj(selected));
  const meshOp = (tool: string, args: Record<string, unknown>) => () => {
    const m = meshSel();
    if (m) void run(tool, { name: m.name, ...args });
  };
  let project: ProjectInfo = { path: null, name: "Sem título", dirty: false, savedAt: null, recent: [], recovery: null };
  const menus: Record<string, Item[]> = {
    get file(): Item[] {
      return [
      { label: "Novo projeto", key: "⌘N", icon: "file", run: () => void projectCmd("new") },
      { label: "Abrir…", key: "⌘O", run: () => void projectCmd("open") },
      ...project.recent.slice(0, 5).map((p) => ({ label: `  ${fileName(p)}`, run: () => void projectCmd("open-path", p) })),
      { sep: true },
      { label: "Salvar", key: "⌘S", run: () => void projectCmd("save") },
      { label: "Salvar como…", key: "⇧⌘S", run: () => void projectCmd("save-as") },
      ...(project.recovery ? [{ label: "Recuperar a última cena", run: () => void projectCmd("recover") }] : []),
      { sep: true },
      { label: "Trazer modelo…", key: "⌘I", icon: "upload", run: () => void importer.choose() },
      { label: "Exportar .glb…", key: "⌘E", icon: "download", run: () => void exportFile() },
      { label: "Exportar leve pro jogo…", icon: "download", run: () => void exportFile(true) },
      { label: "Exportar leve, com imagem comprimida…", icon: "download", run: () => void exportMenu.save({ light: true, textures: "webp" }) },
      { label: "Exportar em outro formato…", icon: "download", run: () => exportMenu.open() },
      { sep: true },
      { label: "Ajustes…", key: "⌘,", run: openSettings },
      ];
    },
    edit: [
      { label: "Desfazer", key: "⌘Z", icon: "undo", run: () => void run("undo"), enabled: () => Boolean(history.undo) },
      { label: "Refazer", key: "⇧⌘Z", icon: "redo", run: () => void run("redo"), enabled: () => Boolean(history.redo) },
      { sep: true },
      { label: "Selecionar tudo", key: "⌘A", icon: "selectAll", run: selectEverything },
      { label: "Juntar num grupo", key: "⌘G", icon: "group", run: () => void groupSelected(), enabled: several },
      { label: "Duplicar", key: "⇧D", icon: "copy", run: () => void duplicate(), enabled: hasSel },
      { label: "Apagar", key: "X", icon: "trash", run: () => void remove(), enabled: hasSel },
      { label: "Desmarcar", key: "Esc", run: () => select(null), enabled: hasSel },
    ],
    object: [
      { label: "Selecionar", key: "Q", icon: "pointer", run: () => setTool("select"), checked: () => tool === "select" },
      { label: "Mover", key: "G", icon: "move", run: () => setTool("translate"), checked: () => tool === "translate" },
      { label: "Girar", key: "R", icon: "rotate", run: () => setTool("rotate"), checked: () => tool === "rotate" },
      { label: "Escalar", key: "S", icon: "scale", run: () => setTool("scale"), checked: () => tool === "scale" },
      { sep: true },
      ...cut.menu(() => selected),
      { sep: true },
      { label: "Copiar espelhado pro lado", icon: "mirror", run: () => void mirrorCopy(selected!, "x", run, select, toast), enabled: () => Boolean(obj(selected)) },
      { label: "Copiar espelhado pra trás", icon: "mirror", run: () => void mirrorCopy(selected!, "z", run, select, toast), enabled: () => Boolean(obj(selected)) },
      { label: "Copiar espelhado pra cima", icon: "mirror", run: () => void mirrorCopy(selected!, "y", run, select, toast), enabled: () => Boolean(obj(selected)) },
      { label: "Deixar igual dos dois lados", icon: "mirror", run: () => void mirrorSame(selected!, "x", "+", run, toast), enabled: () => Boolean(meshSel()) },
      { sep: true },
      { label: "Enquadrar", key: "F", icon: "focus", run: () => focusOn(selected) },
      { label: "Pintar com o mouse", icon: "brush", run: () => painter.start(), checked: () => painter.active, enabled: () => content.children.length > 0 },
      { label: "Modo foco (360°)", key: "/", icon: "turntable", run: toggleFocus, checked: () => focus.active },
    ],
    mesh: [
      { label: "Modo de edição", key: "Tab", icon: "editMode", run: () => toggleEdit(), enabled: () => Boolean(meshSel()) && !isSkinned(meshSel()) },
      { label: "Esculpir com pincel", icon: "sculptDraw", run: () => sculptor.start(), checked: () => sculptor.active, enabled: () => Boolean(meshSel()) && !isSkinned(meshSel()) },
      { sep: true },
      { label: "Subdividir e arredondar", icon: "subdivide", run: meshOp("subdivide", { levels: 1, smooth: true }), enabled: () => Boolean(meshSel()) },
      { label: "Subdividir sem arredondar", icon: "subdivide", run: meshOp("subdivide", { levels: 1, smooth: false }), enabled: () => Boolean(meshSel()) },
      { sep: true },
      { label: "Puxar o topo pra fora", icon: "extrudeUp", run: meshOp("extrude_faces", { direction: [0, 1, 0], distance: 0.1, inset: 1 }), enabled: () => Boolean(meshSel()) },
      { label: "Afundar a frente", icon: "extrudeUp", run: meshOp("extrude_faces", { direction: [0, 0, 1], distance: -0.05, inset: 0.7 }), enabled: () => Boolean(meshSel()) },
      { sep: true },
      { label: "Relevo de pedra", icon: "wave", run: meshOp("add_detail", { amount: 0.04, frequency: 3, octaves: 5, seed: 1 }), enabled: () => Boolean(meshSel()) },
      { label: "Alisar", icon: "smooth", run: meshOp("smooth_mesh", { iterations: 3, strength: 0.5 }), enabled: () => Boolean(meshSel()) },
      { label: "Otimizar: tirar o que não aparece", icon: "simplify", run: () => void optimize() },
      { label: "O que está pesado?", icon: "weight", run: () => game.open() },
      { label: "Peças atravessadas?", icon: "overlap", run: () => fit.open() },
      { label: "Simplificar pela metade", icon: "simplify", run: meshOp("simplify_mesh", { ratio: 0.5 }), enabled: () => Boolean(meshSel()) },
    ],
    view: [
      { label: "Tutorial de 1 minuto", icon: "check", run: () => tutorial.start() },
      { sep: true },
      { label: "Frente", key: "1", run: () => setView("front") },
      { label: "Lado", key: "3", run: () => setView("right") },
      { label: "Topo", key: "7", run: () => setView("top") },
      { label: "Perspectiva", key: "0", run: () => setView("iso") },
      { sep: true },
      { label: "Material", icon: "material", run: () => setShading("material"), checked: () => shading === "material" },
      { label: "Sólido", icon: "solid", run: () => setShading("solid"), checked: () => shading === "solid" },
      { label: "Arame", icon: "wire", run: () => setShading("wire"), checked: () => shading === "wire" },
      { label: "Raio-X", icon: "xray", run: () => setShading("xray"), checked: () => shading === "xray" },
      { sep: true },
      { label: "Ossos", key: "B", icon: "bone", run: () => toggleBones(), checked: () => showBones },
      { label: "Formas de colisão", run: () => game.toggleCollision(), checked: () => game.collision },
      { label: "Como fica de longe", run: () => game.setFar(game.far ? 0 : 2), checked: () => game.far > 0 },
      { label: "Chão", icon: "grid", run: () => $("tool-grid").click(), checked: () => grid.visible },
      { label: "Noite", icon: "sun", run: () => setNight(!isNight()), checked: isNight },
    ],
  };
  // No modo de edição, o menu Malha mostra as operações de vértice, aresta e face.
  const menuFor = (name: string): Item[] => (name === "mesh" && edit.active ? edit.menuItems(() => toggleEdit()) : menus[name]);
  const barPop = $("bar-pop");
  let barOpen: string | null = null;
  function openBar(name: string) {
    closeMenu();
    const btn = document.querySelector<HTMLButtonElement>(`[data-menu="${name}"]`)!;
    document.querySelectorAll("[data-menu]").forEach((b) => b.setAttribute("aria-expanded", "false"));
    btn.setAttribute("aria-expanded", "true");
    barOpen = name;
    const r = btn.getBoundingClientRect();
    if (name === "add") {
      barPop.hidden = true;
      openMenu(r.left, r.bottom + 4);
      $("btn-add").setAttribute("aria-expanded", "true");
      return;
    }
    barPop.innerHTML = menuFor(name)
      .map((it, i) => {
        if (it.sep) return `<div class="msep"></div>`;
        const on = it.checked?.();
        const lead = it.checked ? `<span class="chk">${on ? icon("check", 14) : ""}</span>` : `<span class="ic">${it.icon ? icon(it.icon, 15) : ""}</span>`;
        return `<button role="menuitem" data-i="${i}" ${it.enabled && !it.enabled() ? "disabled" : ""}>${lead}${it.label}${it.key ? `<kbd>${keys(it.key)}</kbd>` : ""}</button>`;
      })
      .join("");
    barPop.hidden = false;
    barPop.style.left = `${r.left}px`;
    barPop.style.top = `${r.bottom + 4}px`;
  }
  function closeBar() {
    barPop.hidden = true;
    barOpen = null;
    document.querySelectorAll("[data-menu]").forEach((b) => b.setAttribute("aria-expanded", "false"));
  }
  document.querySelectorAll<HTMLButtonElement>("[data-menu]").forEach((b) => {
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      if (barOpen === b.dataset.menu) {
        closeBar();
        closeMenu();
      } else openBar(b.dataset.menu!);
    });
    // Com um menu aberto, passar o mouse em outro abre ele, como no Mac.
    b.addEventListener("pointerenter", () => {
      if (barOpen && barOpen !== b.dataset.menu) openBar(b.dataset.menu!);
    });
  });
  barPop.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-i]");
    if (!b || b.disabled) return;
    const name = barOpen!;
    closeBar();
    menuFor(name)[Number(b.dataset.i)].run?.();
  });
  document.addEventListener("pointerdown", (e) => {
    const t = e.target as HTMLElement;
    if (barOpen && !barPop.contains(t) && !menu.contains(t) && !t.closest("[data-menu]")) {
      closeBar();
      closeMenu();
    }
  });

  // Alças: largura da lateral e divisão entre a lista e as propriedades (lembradas entre aberturas).
  const root = document.documentElement;
  const savedW = Number(localStorage.getItem("side-w"));
  const savedSplit = Number(localStorage.getItem("split"));
  if (savedW) root.style.setProperty("--side-w", `${savedW}px`);
  if (savedSplit) $("side").style.setProperty("--split", `${savedSplit}px`);
  function dragHandle(el: HTMLElement, onMove: (e: PointerEvent) => void, onEnd: () => void) {
    el.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      el.classList.add("drag");
      el.setPointerCapture(e.pointerId);
      const move = (ev: PointerEvent) => onMove(ev);
      const up = () => {
        el.classList.remove("drag");
        el.removeEventListener("pointermove", move);
        el.removeEventListener("pointerup", up);
        onEnd();
      };
      el.addEventListener("pointermove", move);
      el.addEventListener("pointerup", up);
    });
  }
  dragHandle(
    $("rz-side"),
    (e) => root.style.setProperty("--side-w", `${Math.round(Math.min(Math.max(innerWidth - e.clientX, 260), innerWidth * 0.5))}px`),
    () => localStorage.setItem("side-w", String(parseInt(getComputedStyle(root).getPropertyValue("--side-w")))),
  );
  dragHandle(
    $("rz-split"),
    (e) => {
      const r = $("side").getBoundingClientRect();
      $("side").style.setProperty("--split", `${Math.round(Math.min(Math.max(e.clientY - r.top, 120), r.height - 160))}px`);
    },
    () => localStorage.setItem("split", String(parseInt($("side").style.getPropertyValue("--split")))),
  );

  // Desfazer, refazer, exportar
  // "delete_object caixa" vira "apagou caixa".
  const plain = (summary: string) => {
    const [tool, ...rest] = summary.split(" ");
    return [toolNames[tool] ?? tool, fileName(rest.join(" "))].filter(Boolean).join(" ");
  };
  function renderHistory() {
    $<HTMLButtonElement>("btn-undo").disabled = !history.undo;
    $<HTMLButtonElement>("btn-redo").disabled = !history.redo;
    $("btn-undo").dataset.tip = history.undo ? `Desfazer: ${plain(history.undo)} (${keys("⌘Z")})` : "Nada pra desfazer";
    $("btn-redo").dataset.tip = history.redo ? `Refazer: ${plain(history.redo)} (${keys("⇧⌘Z")})` : "Nada pra refazer";
    $("st-undo").textContent = history.undo ? `${keys("⌘Z")} desfaz: ${plain(history.undo)}` : "";
  }
  $("btn-undo").addEventListener("click", () => void run("undo"));
  $("btn-redo").addEventListener("click", () => void run("redo"));
  // Projeto: salvar, abrir e recuperar passam pelas mesmas ferramentas da IA.
  async function projectCmd(cmd: string, arg?: string) {
    const res = await window.creator.project(cmd, arg);
    if (!res) return;
    if (res.isError) toast(res.content[0]?.text ?? "Erro no projeto", true);
    else if (cmd !== "new") toast(res.content[0]?.text ?? "Pronto");
  }
  window.creator.onProject((p) => {
    project = p;
    $("proj-name").textContent = p.name;
    $("proj").title = p.path ?? "Projeto ainda não salvo";
    $("proj-dot").hidden = !p.dirty;
    const rec = $("empty-recover") as HTMLButtonElement;
    rec.hidden = !p.recovery;
    const info = $("empty-recover-info");
    info.hidden = !p.recovery;
    if (p.recovery) {
      const when = new Date(p.recovery.savedAt).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
      info.textContent = `${p.recovery.pieces} ${p.recovery.pieces === 1 ? "peça" : "peças"}, de ${when}${p.recovery.project ? ` (${fileName(p.recovery.project)})` : ""}`;
    }
  });
  $("btn-settings").addEventListener("click", openSettings);
  $("empty-open").addEventListener("click", () => void projectCmd("open"));
  $("empty-recover").addEventListener("click", () => void projectCmd("recover"));
  void window.creator.project("status");

  const exportMenu = createExportMenu({
    button: $("btn-export"),
    toast,
    picked: () => (all ? [] : several() ? [...many] : obj(selected) ? [selected!] : []),
  });
  const exportFile = (light = prefs.exportLight) => exportMenu.save({ light });
  // Otimiza o grupo selecionado; com uma peça só ou nada selecionado, a cena inteira.
  async function optimize() {
    const o = obj(selected);
    const res = await run("remove_hidden_faces", o && !(o instanceof THREE.Mesh) && !(o instanceof THREE.Bone) ? { target: o.name } : {});
    if (res && !res.isError) toast(res.content[0]?.text ?? "Otimizado");
  }
  $("btn-optimize").addEventListener("click", () => void optimize());

  // Ferramentas da lateral da área 3D
  document.querySelectorAll<HTMLButtonElement>("[data-tool]").forEach((b) => b.addEventListener("click", () => setTool(b.dataset.tool as Tool)));
  function focusOn(name: string | null) {
    world.updateMatrixWorld(true);
    frameBox(boxOf(obj(name) ?? content));
  }
  // Enquadra várias de uma vez; osso não tem malha, então vale um espaço em volta dele.
  function lookAll(names: string[]) {
    world.updateMatrixWorld(true);
    const box = new THREE.Box3();
    for (const o of names.map(obj)) if (o) box.union(o instanceof THREE.Bone ? new THREE.Box3().setFromCenterAndSize(o.getWorldPosition(new THREE.Vector3()), new THREE.Vector3(0.3, 0.3, 0.3)) : boxOf(o));
    frameBox(box);
  }
  function frameBox(box: THREE.Box3) {
    if (box.isEmpty()) return;
    const dir = camera.position.clone().sub(orbit.target).normalize();
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const dist = Math.max(sphere.radius, 0.004) / Math.sin(THREE.MathUtils.degToRad(camera.fov) / 2) * 1.3;
    glideTo((cam) => {
      cam.position.copy(sphere.center).addScaledVector(dir, dist);
      cam.near = dist / 1000;
      cam.far = dist * 200;
      return sphere.center.clone();
    });
    userCamera = true;
  }
  $("tool-frame").addEventListener("click", () => focusOn(selected));
  const toggleBones = () => {
    showBones = !showBones;
    if (bones) bones.visible = showBones && !focus.active;
    $("tool-bones").setAttribute("aria-pressed", String(showBones));
  };
  $("tool-bones").addEventListener("click", toggleBones);
  $("tool-grid").addEventListener("click", () => {
    grid.visible = !grid.visible;
    stage.shadow.visible = grid.visible;
    $("tool-grid").setAttribute("aria-pressed", String(grid.visible));
  });

  function setView(view: "front" | "right" | "top" | "iso") {
    world.updateMatrixWorld(true);
    const box = boxOf(obj(selected) ?? content);
    if (box.isEmpty()) box.setFromCenterAndSize(new THREE.Vector3(0, 0.5, 0), new THREE.Vector3(1, 1, 1));
    glideTo((cam) => {
      const t = frame(cam, box, view, 1.35);
      cam.up.set(0, 1, 0);
      return t;
    });
    userCamera = true;
    $("vp-view").textContent = { front: "Frente", right: "Direita", top: "Cima", iso: "Perspectiva" }[view];
  }

  // Linha do tempo
  const clipSel = $<HTMLSelectElement>("tl-clip");
  function renderTimeline(keep: string | null, time: number) {
    $("timeline").hidden = clips.length === 0;
    clipSel.innerHTML = clips.map((c) => `<option>${esc(c.name)}</option>`).join("");
    if (!clips.length) {
      stopAnimation();
      return;
    }
    const name = keep && clips.some((c) => c.name === keep) ? keep : clips[0].name;
    clipSel.value = name;
    setClip(name, time, playing);
  }

  function setClip(name: string, time = 0, play = false) {
    mixer?.stopAllAction();
    const clip = clips.find((c) => c.name === name);
    if (!clip) return;
    mixer = new THREE.AnimationMixer(content);
    action = mixer.clipAction(clip);
    action.play();
    action.paused = !play;
    action.time = Math.min(time, clip.duration);
    mixer.update(0);
    playing = play;
    // O pincel trabalha na pose parada, a mesma em que a peça foi montada.
    if (brushing()) mixer.stopAllAction();
    animPanel.render();
    renderPlay();
  }

  // Toca a animação que acabou de ser criada; se a cena nova ainda não chegou na janela, espera por ela.
  let wanted: string | null = null;
  function playClip(name: string) {
    const here = clips.some((c) => c.name === name);
    wanted = here ? null : name;
    if (!here) return;
    clipSel.value = name;
    setClip(name, 0, true);
  }

  function stopAnimation() {
    if (!action) return;
    playing = false;
    action.paused = true;
    renderPlay();
  }

  function renderPlay() {
    const b = $("tl-play");
    b.innerHTML = icon(playing ? "pause" : "play");
    b.setAttribute("aria-label", playing ? "Pausar" : "Tocar");
  }

  // Modo Animar: abre a animação parada, com as alças na cena; se ela ainda não chegou na janela, espera.
  let toAnimate: string | null = null;
  function openClip(name: string, time = 0) {
    clipSel.value = name;
    setClip(name, time, false);
  }
  function animate(name: string) {
    const here = clips.some((c) => c.name === name);
    toAnimate = here ? null : name;
    if (!here) return;
    openClip(name);
    animPanel.toggle(true);
  }
  const animPanel = createAnimPanel({
    content,
    camera,
    viewport: $("viewport"),
    canvas: renderer.domElement,
    esc,
    run,
    ask: (name, args) => window.creator.invoke(name, args),
    toast,
    clip: () => action?.getClip() ?? null,
    clips: () => clips,
    time: () => action?.time ?? 0,
    seek: (t) => action && setClip(action.getClip().name, t, false),
    stop: stopAnimation,
    open: (name) => (clips.some((c) => c.name === name) ? openClip(name) : (wantedStill = name)),
    selected: () => obj(selected),
    busy: () => painter.active || edit.active || cut.active || focus.active,
    refresh: () => select(current(), true),
  });
  let wantedStill: string | null = null;

  clipSel.addEventListener("change", () => {
    setClip(clipSel.value, 0, !animPanel.active);
    animPanel.clipChanged();
  });
  function togglePlay() {
    if (!action) return;
    if (!playing && action.time >= action.getClip().duration - 1e-3) action.time = 0;
    playing = !playing;
    action.paused = !playing;
    renderPlay();
  }
  $("tl-play").addEventListener("click", togglePlay);
  const track = $("tl-track");
  track.addEventListener("pointerdown", (e) => {
    if (!action) return;
    track.setPointerCapture(e.pointerId);
    const seek = (ev: PointerEvent) => {
      const r = track.getBoundingClientRect();
      const f = Math.min(Math.max((ev.clientX - r.left) / r.width, 0), 1);
      stopAnimation();
      action!.time = animPanel.snap(f * action!.getClip().duration);
      mixer!.update(0);
    };
    seek(e);
    track.onpointermove = (ev) => seek(ev);
    track.onpointerup = () => (track.onpointermove = null);
  });

  // Setas das IAs: cada IA que mexe na cena tem a sua, que voa até a peça que ela está criando ou mudando.
  const cursorVerbs: Record<string, string> = {
    add_shape: "criando",
    add_group: "criando grupo",
    add_bone: "criando osso",
    update_object: "ajustando",
    update_shape: "mudando medidas de",
    duplicate_object: "duplicando",
    transform_objects: "mexendo em várias peças",
    duplicate_objects: "copiando várias peças",
    group_objects: "juntando num grupo",
    paint_objects: "pintando várias peças",
    delete_objects: "apagando várias peças",
    mirror: "espelhando",
    combine: "recortando",
    delete_object: "apagando",
    bind_to_bone: "prendendo",
    bind_skin: "prendendo a pele de",
    unbind: "soltando",
    add_animation: "animando",
    add_ready_animation: "animando",
    pose_ik: "movendo mãos e pés em",
    edit_animation: "ajustando a animação",
    shape_key: "mudando a expressão de",
    undo: "desfazendo",
    redo: "refazendo",
    render_view: "conferindo nas fotos",
    describe_scene: "medindo",
    export_glb: "exportando",
    export_model: "exportando",
    check_file: "conferindo o arquivo",
    import_model: "trazendo o modelo",
    select_object: "mostrando",
    extrude_faces: "extrudando",
    deform_mesh: "deformando",
    sculpt_strokes: "esculpindo",
    subdivide: "subdividindo",
    add_detail: "pondo relevo em",
    smooth_mesh: "alisando",
    simplify_mesh: "simplificando",
    remove_hidden_faces: "otimizando",
    check_weight: "pesando",
    check_fit: "conferindo o encaixe",
    allow_fit: "aceitando o encaixe de",
    set_lod: "fazendo versões de longe de",
    set_person_detail: "mudando o detalhe de",
    set_collision: "pondo colisão em",
    set_texture: "texturizando",
    unwrap_uv: "abrindo a peça",
    check_textures: "medindo as imagens",
    bake_detail: "passando o detalhe de",
    set_texture_size: "mudando o tamanho das imagens",
    set_image: "pondo imagem em",
    add_decal: "colando",
    set_smart_material: "pintando",
    add_prefab: "montando",
    scatter: "espalhando",
    repeat_on_curve: "pondo em fila",
    add_light: "iluminando com",
    update_light: "ajustando a luz",
    set_ambient: "mudando a claridade",
    edit_mesh: "editando",
    get_mesh: "lendo a malha de",
  };

  interface Cursor {
    el: HTMLElement;
    text: HTMLElement;
    pulse: HTMLElement;
    target: string | null;
    // Meio da peça, medido uma vez só por cena e por alvo: medir a cena inteira a cada quadro pesava.
    goal?: THREE.Vector3 | null;
    at: THREE.Vector2;
    seen: number;
    offset: THREE.Vector2;
  }
  const cursors = new Map<string, Cursor>();

  function cursorFor(agent: string): Cursor {
    let c = cursors.get(agent);
    if (c) return c;
    const el = document.createElement("div");
    el.className = "ai-cursor";
    el.setAttribute("aria-hidden", "true");
    el.innerHTML =
      '<svg width="20" height="22" viewBox="0 0 20 22"><path d="M2 2 L17 10.2 L10.3 11.9 L7.2 18.6 Z" fill="var(--accent)" stroke="#fff6ee" stroke-width="1.6" stroke-linejoin="round"/></svg>' +
      `<span class="pulse"></span><span class="tag"><b>${esc(agent)}</b><span></span></span>`;
    $("viewport").appendChild(el);
    // Várias setas no mesmo alvo ficam lado a lado, não uma em cima da outra.
    const n = cursors.size;
    const offset = new THREE.Vector2((n % 3) * 26 - 0, Math.floor(n / 3) * 30 + (n % 3) * 8);
    c = { el, text: el.querySelector(".tag span")!, pulse: el.querySelector(".pulse")!, target: null, at: new THREE.Vector2(-1, -1), seen: 0, offset };
    cursors.set(agent, c);
    return c;
  }

  function pointCursor(a: Activity) {
    const verb = cursorVerbs[a.tool];
    if (!verb) return;
    const c = cursorFor(a.agent?.trim() || "Claude");
    const target = a.summary.slice(a.tool.length).trim() || null;
    const label = a.tool.startsWith("export_") || !target ? "" : ` ${target}`;
    c.text.textContent = `${verb}${label}`;
    if (target && obj(target)) c.target = target;
    else if (a.tool === "render_view" || a.tool === "describe_scene") c.target = null;
    c.seen = performance.now();
    c.goal = undefined;
    idle.keep(500);
    setTimeout(() => idle.keep(1), prefs.cursorTime * 1000 + 50);
    c.el.classList.add("on");
    c.pulse.classList.remove("go");
    void c.pulse.offsetWidth;
    c.pulse.classList.add("go");
  }

  // Perguntar o tamanho pra página a cada quadro fazia ela arrumar tudo de novo: vale o do último ajuste.
  const hostSize = new THREE.Vector2();
  // Devolve true enquanto alguma seta ainda está voando.
  function updateCursors(dt: number): boolean {
    let flying = false;
    const { x: w, y: h } = hostSize;
    for (const c of cursors.values()) {
      if (!c.el.classList.contains("on")) continue;
      if (performance.now() - c.seen > prefs.cursorTime * 1000) {
        c.el.classList.remove("on");
        continue;
      }
      if (c.goal === undefined) {
        const box = boxOf(obj(c.target) ?? content);
        c.goal = box.isEmpty() ? null : box.getCenter(new THREE.Vector3());
      }
      const goal = new THREE.Vector2(w / 2, h / 2);
      if (c.goal) {
        const p = c.goal.clone().project(camera);
        goal.set(((p.x + 1) / 2) * w, ((1 - p.y) / 2) * h);
      }
      goal.add(c.offset);
      if (c.at.x < 0) c.at.copy(goal).add(new THREE.Vector2(90, 70));
      // Aproxima com amortecimento: rápido no começo, suave na chegada.
      c.at.lerp(goal, prefs.reduceMotion ? 1 : 1 - Math.exp(-dt * 9));
      if (c.at.distanceTo(goal) > 0.3) flying = true;
      else c.at.copy(goal);
      c.el.style.transform = `translate(${c.at.x}px, ${c.at.y}px)`;
    }
    return flying;
  }

  // Atividade
  const log = $("activity");
  let entries = 0;
  let lastIa = 0;
  const toolNames: Record<string, string> = {
    add_shape: "criou",
    add_group: "criou grupo",
    paint_strokes: "pintou",
    clear_paint: "tirou a pintura de",
    add_bone: "criou osso",
    update_object: "mudou",
    update_shape: "mudou medidas de",
    duplicate_object: "duplicou",
    transform_objects: "mexeu em várias peças",
    group_objects: "juntou num grupo",
    paint_objects: "pintou várias peças",
    delete_objects: "apagou várias peças",
    mirror: "espelhou",
    combine: "furou ou juntou",
    save_project: "salvou o projeto",
    open_project: "abriu o projeto",
    new_project: "começou um projeto novo",
    recover_last_scene: "recuperou a última cena",
    get_project: "conferiu o projeto",
    duplicate_objects: "copiou várias peças",
    delete_object: "apagou",
    clear_scene: "limpou a cena",
    bind_to_bone: "prendeu",
    bind_skin: "prendeu a pele de",
    unbind: "soltou",
    add_animation: "criou animação",
    add_ready_animation: "animou",
    pose_ik: "moveu mãos e pés em",
    edit_animation: "ajustou a animação",
    get_animation: "leu a animação",
    get_rig: "mediu o esqueleto de",
    shape_key: "mudou a expressão de",
    delete_animation: "apagou animação",
    undo: "desfez",
    redo: "refez",
    render_view: "tirou fotos",
    describe_scene: "leu a cena",
    export_glb: "exportou",
    export_model: "exportou",
    check_file: "conferiu o arquivo",
    import_model: "trouxe o modelo",
    get_selection: "viu a seleção",
    select_object: "selecionou",
    extrude_faces: "extrudou",
    deform_mesh: "deformou",
    sculpt_strokes: "esculpiu",
    subdivide: "subdividiu",
    add_detail: "pôs relevo em",
    smooth_mesh: "alisou",
    simplify_mesh: "simplificou",
    set_modifiers: "mudou os modificadores de",
    apply_modifiers: "aplicou os modificadores de",
    remove_hidden_faces: "otimizou",
    check_weight: "pesou",
    check_fit: "conferiu o encaixe",
    allow_fit: "aceitou o encaixe de",
    set_lod: "fez versões de longe de",
    set_person_detail: "mudou o detalhe de",
    set_collision: "pôs colisão em",
    set_texture: "texturizou",
    unwrap_uv: "abriu a peça",
    check_textures: "mediu as imagens",
    bake_detail: "passou o detalhe de",
    set_texture_size: "mudou o tamanho das imagens",
    set_image: "pôs imagem em",
    add_decal: "colou o adesivo",
    set_smart_material: "aplicou material em",
    add_prefab: "montou",
    scatter: "espalhou",
    repeat_on_curve: "pôs em fila",
    add_light: "criou a luz",
    update_light: "mudou a luz",
    set_ambient: "mudou a claridade do ambiente",
    edit_mesh: "editou a malha de",
    get_mesh: "leu a malha de",
  };
  function describe(a: Activity) {
    const verb = toolNames[a.tool] ?? a.tool;
    const target = a.summary.slice(a.tool.length).trim();
    return `${verb}${target ? ` <code>${esc(fileName(target))}</code>` : ""}`;
  }
  window.creator.onActivity((a) => {
    entries++;
    $("act-count").textContent = String(entries);
    const time = new Date(a.at).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    const who = a.source === "ia" ? esc(a.agent?.trim() || "Claude") : "Você";
    const row = document.createElement("div");
    row.className = `entry ${a.source}${a.ok ? "" : " fail"}`;
    row.innerHTML = `<span class="who">${icon(a.source === "ia" ? "terminal" : "user", 14)}</span><span>${who} ${describe(a)}${a.ok ? "" : " (falhou)"}</span><span class="t">${time}</span>`;
    log.prepend(row);
    while (log.childElementCount > 300) log.lastElementChild!.remove();
    $("st-last").innerHTML = `<span class="who ${a.source}">${icon(a.source === "ia" ? "terminal" : "user", 13)}</span>${who} ${describe(a)}`;
    if (a.source === "ia") {
      lastIa = performance.now();
      if (a.ok) pointCursor(a);
      renderConn();
    }
  });

  document.querySelectorAll<HTMLButtonElement>(".tabs [role=tab]").forEach((tab) =>
    tab.addEventListener("click", () => {
      document.querySelectorAll<HTMLButtonElement>(".tabs [role=tab]").forEach((t) => t.setAttribute("aria-selected", String(t === tab)));
      $("outliner").hidden = tab.dataset.tab !== "scene";
      $("library").hidden = tab.dataset.tab !== "library";
      $("activity").hidden = tab.dataset.tab !== "activity";
    }),
  );

  // Conexão com a IA
  let status = { standalone: true, client: null as string | null, connectCmd: "" };
  const clientLabel = (c: string | null) => (c && /claude/i.test(c) ? "Claude Code" : c ?? "IA");
  let connTimer = 0;
  let connText = "";
  function renderConn() {
    const el = $("conn");
    const busy = performance.now() - lastIa < 2500;
    // Só volta a conferir se a IA parou enquanto ela está trabalhando.
    clearTimeout(connTimer);
    if (busy) connTimer = window.setTimeout(renderConn, 1000);
    const text = status.standalone
      ? `<span class="dot"></span>Sem IA ${icon("plug", 13)}`
      : `<span class="dot"></span>${busy ? `${clientLabel(status.client)} modelando` : `${clientLabel(status.client)} conectado`}`;
    if (text === connText) return;
    connText = text;
    el.className = `conn${status.standalone ? "" : busy ? " busy" : " on"}`;
    el.innerHTML = text;
  }
  window.creator.onStatus((s) => {
    status = s;
    renderConn();
    $("conn-pop").innerHTML = s.standalone
      ? `<h3>Ligar no Claude Code</h3><p>Com isso o Claude modela junto com você, nesta mesma cena. Rode no terminal:</p><code>${esc(s.connectCmd)}</code><button class="btn primary" id="copy-cmd">${icon("copy", 14)}Copiar comando</button>`
      : `<h3>${esc(clientLabel(s.client))} conectado</h3><p>Tudo que você faz aqui, ele também consegue fazer, e vice-versa. As ações dele aparecem na aba Atividade.</p>`;
    document.getElementById("copy-cmd")?.addEventListener("click", async () => {
      await navigator.clipboard.writeText(s.connectCmd);
      toast("Comando copiado");
    });
  });
  $("conn").addEventListener("click", () => {
    const pop = $("conn-pop");
    pop.hidden = !pop.hidden;
    const r = $("conn").getBoundingClientRect();
    pop.style.top = `${r.bottom + 8}px`;
    pop.style.left = `${r.right - pop.getBoundingClientRect().width}px`;
  });

  // Dicas ao passar o mouse
  const tip = $("tip");
  document.addEventListener("pointerover", (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>("[data-tip]");
    if (!el) return void (tip.hidden = true);
    tip.textContent = el.dataset.tip!;
    tip.hidden = false;
    const r = el.getBoundingClientRect();
    const inTools = el.closest(".tools");
    tip.style.left = `${inTools ? r.right + 8 : r.left}px`;
    tip.style.top = `${inTools ? r.top + 7 : r.bottom + 6}px`;
  });

  // Atalhos no estilo do Blender
  let mouse = { x: innerWidth / 2, y: innerHeight / 2 };
  addEventListener("pointermove", (e) => (mouse = { x: e.clientX, y: e.clientY }));
  addEventListener("keydown", (e) => {
    const typing = e.target instanceof Element && e.target.closest("input, select, textarea");
    const mod = e.metaKey || e.ctrlKey;
    if (!typing && !mod && animPanel.key(e)) return e.preventDefault();
    if (mod && e.key.toLowerCase() === "z") {
      if (typing) return;
      e.preventDefault();
      void run(e.shiftKey ? "redo" : "undo");
      return;
    }
    if (mod && e.key.toLowerCase() === "e" && !typing) {
      e.preventDefault();
      return void exportFile();
    }
    if (mod && e.key.toLowerCase() === "g" && !typing) {
      e.preventDefault();
      return void groupSelected();
    }
    if (mod && e.key.toLowerCase() === "a" && !typing) {
      e.preventDefault();
      return selectEverything();
    }
    // No app o menu nativo já pega estes atalhos; aqui vale pro teste e se o menu não existir.
    if (mod && !typing && ["s", "o", "n"].includes(e.key.toLowerCase())) {
      e.preventDefault();
      const k = e.key.toLowerCase();
      return void projectCmd(k === "s" ? (e.shiftKey ? "save-as" : "save") : k === "o" ? "open" : "new");
    }
    if (edit.active && !typing && edit.key(e)) return e.preventDefault();
    if (edit.active && !typing && mod && !e.shiftKey) {
      const k = e.key.toLowerCase();
      if (k === "b" || (k === "r" && e.ctrlKey)) {
        e.preventDefault();
        if (k === "b") void edit.ops.bevel();
        else void edit.ops.loopCut(mouse.x, mouse.y);
        return;
      }
    }
    if (typing || mod) return;
    if (!barPop.hidden && e.key === "Escape") return closeBar();
    if (e.key === "Tab") {
      e.preventDefault();
      return toggleEdit();
    }
    if (edit.active && editKey(e)) {
      e.preventDefault();
      return;
    }
    if (focus.key(e)) return e.preventDefault();
    if (e.key === "/") {
      e.preventDefault();
      return toggleFocus();
    }
    if (sculptor.key(e.key)) return e.preventDefault();
    if (!e.shiftKey && curve.key(e.key.toLowerCase())) return e.preventDefault();
    if (e.key === "Escape") {
      if (painter.active) return painter.stop();
      if (sculptor.active) return sculptor.stop();
      if (tutorial.active) return tutorial.close();
      if (cut.active) return cut.cancel();
      if (focus.active) return focus.exit();
      closeMenu();
      if (scatterPanel.isOpen) return scatterPanel.close();
      if (game.isOpen) return game.close();
      if (fit.isOpen) return fit.close();
      $("conn-pop").hidden = true;
      adding = false;
      return select(null);
    }
    if (e.shiftKey && e.key.toLowerCase() === "a") {
      e.preventDefault();
      return openMenu(mouse.x, mouse.y);
    }
    if (e.shiftKey && e.key.toLowerCase() === "d") return void duplicate();
    const k = e.key.toLowerCase();
    if (k === "a") toggleAll();
    else if (k === "q") setTool("select");
    else if (k === "g") setTool("translate");
    else if (k === "r") setTool("rotate");
    else if (k === "s") setTool("scale");
    else if (k === "f") focusOn(selected);
    else if (k === "b") toggleBones();
    else if (k === "x" || e.key === "Delete" || e.key === "Backspace") void remove();
    else if (k === "z") setShading(shadingOrder[(shadingOrder.indexOf(shading) + 1) % shadingOrder.length]);
    else if (k === "1") setView("front");
    else if (k === "3") setView("right");
    else if (k === "7") setView("top");
    else if (k === "0") setView("iso");
    else if (e.key === " ") {
      e.preventDefault();
      if (focus.active && !clips.length) focus.spin();
      else togglePlay();
    }
  });

  // Teclas do modo de edição (como no Blender); devolve true se a tecla era dele.
  function editKey(e: KeyboardEvent): boolean {
    const k = e.key.toLowerCase();
    if (e.key === "Escape") {
      toggleEdit();
      return true;
    }
    if (k === "1" || k === "2" || k === "3") {
      edit.setKind(k === "1" ? "vert" : k === "2" ? "edge" : "face");
      return true;
    }
    if (k === "a" && !e.shiftKey) {
      edit.selectAll();
      return true;
    }
    if (e.shiftKey && k === "n") {
      void edit.ops.flip();
      return true;
    }
    // Duplicar a peça inteira não faz sentido aqui dentro.
    if (e.shiftKey && k === "d") return true;
    if (e.shiftKey) return false;
    const act: Record<string, () => unknown> = {
      e: edit.ops.extrude,
      i: edit.ops.inset,
      x: edit.ops.delete,
      delete: edit.ops.delete,
      backspace: edit.ops.delete,
      m: edit.ops.merge,
      f: edit.ops.fill,
    };
    if (act[k]) {
      void act[k]();
      return true;
    }
    return false;
  }

  // Tamanho e laço de desenho
  function resize() {
    const w = host.clientWidth;
    const h = host.clientHeight;
    hostSize.set(w, h);
    renderer.setSize(w, h, false);
    composer.setSize(w, h);
    outline.resolution.set(w, h);
    camera.aspect = w / Math.max(h, 1);
    camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(host);
  resize();

  gizmo.addEventListener("change", () => idle.wake(120));
  let clock = "";
  let tutorialTimer = 0;
  function showTime() {
    if (!action) return;
    const head = `${(action.time / action.getClip().duration) * 100}%`;
    if (head === clock) return;
    clock = $("tl-head").style.left = head;
    $("tl-time").textContent = `${action.time.toFixed(2)} s`;
  }
  // Um passo do laço. Devolve true enquanto algo se mexe sozinho; se não, o laço para até a próxima novidade (idle.ts).
  function step(dt: number): boolean {
    if (mixer && playing) mixer.update(dt);
    showTime();
    const turning = viewHelper.animating;
    if (turning) viewHelper.update(dt);
    stepCamera(dt);
    const spinning = focus.frame(dt);
    const flying = updateCursors(dt);
    animPanel.frame();
    tutorial.update();
    // A moldura do tutorial acompanha os botões: basta olhar quatro vezes por segundo.
    if (tutorial.active) tutorialTimer ||= window.setTimeout(() => ((tutorialTimer = 0), idle.keep(1)), 250);
    orbit.update();
    lightIcons.frame();
    curve.frame();
    edit.frame();
    const now = performance.now();
    if (pace.rested(now)) idle.wake(1);
    if (idle.needed(playing || gizmo.dragging)) {
      if (idle.turned || playing) pace.moving(now);
      draw();
    }
    return playing || gizmo.dragging || turning || viewHelper.animating || camGoal.active || spinning || flying;
  }
  const pace = createPace(
    (k) => composer.setPixelRatio(renderer.getPixelRatio() * k),
    (ms) => idle.keep(ms),
  );
  (window as unknown as { __pace: unknown }).__pace = pace;
  let outlined = false;
  const outlineTargets = Object.values(outline).filter((t) => t instanceof THREE.WebGLRenderTarget);
  function draw() {
    // Uma vez por quadro basta: cada passada do desenho recalculava a posição de todas as peças.
    world.updateMatrixWorld();
    renderer.clear();
    const apart = gizmo.object && gizmo.object !== pivot ? [...outline.selectedObjects, gizmo.object] : outline.selectedObjects;
    batch.draw(noLots || focus.active || edit.active || brushing() || shading === "wire", apart, () => composer.render());
    drawCorner(renderer);
    // O contorno usa sete imagens do tamanho da tela: sem nada escolhido, devolve a memória.
    if (outline.selectedObjects.length) outlined = true;
    else if (outlined) {
      outlined = false;
      for (const t of outlineTargets) t.dispose();
    }
    trash.empty();
  }
  // Com uma ferramenta na mão, passar o mouse já muda o desenho.
  idle.start(step, () => brushing() || edit.active || cut.active || animPanel.active || curve.ownsGizmo());

  function saving(q: "low" | "normal" | "high") {
    idle.frugal = q === "low";
    // Em Alta a pessoa pediu a imagem inteira sempre.
    pace.enable(q !== "high");
  }
  startSettings({ renderer, composer, outline, camera, orbit, gizmo, grid, shadow: stage.shadow, setShading, resize, refresh: unitChanged, toast, saving, learn: () => tutorial.start() });
  setTool("translate");
  renderOutliner();
  renderProps();
  renderHistory();
  renderConn();
  setTimeout(() => void tutorial.firstTime().then(() => idle.keep(1)), 900);
}
