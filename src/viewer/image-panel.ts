import * as THREE from "three";
import type { PictureSet } from "../picture-types.js";
import { icon } from "./icons.js";

// Seção "Imagem" do painel: usar um arquivo do computador na peça, ajustar o encaixe e colar adesivo.
type Run = (tool: string, args: Record<string, unknown>) => Promise<{ content: { text?: string }[] } | null>;

const uses: [string, string, keyof PictureSet][] = [
  ["color", "Cor", "map"],
  ["normal", "Relevo", "normal"],
  ["roughness", "Aspereza", "rough"],
  ["metal", "Metal", "metal"],
  ["emission", "Brilho", "emissive"],
];
export const IMAGES = /\.(png|jpe?g|webp)$/i;
let use = "color";

const option = (value: string, label: string, on: boolean) => `<option value="${value}" ${on ? "selected" : ""}>${label}</option>`;
const num = (id: string, label: string, value: number, step: number) => `<div class="num"><input type="number" id="${id}" value="${Number(value.toFixed(3))}" step="${step}" aria-label="${label}"></div>`;

function firstMesh(o: THREE.Object3D): THREE.Mesh | null {
  let out: THREE.Mesh | null = null;
  o.traverse((c) => {
    if (!out && c instanceof THREE.Mesh) out = c;
  });
  return out;
}

type Look = (o: THREE.Mesh) => THREE.MeshStandardMaterial;
const pictures = (o: THREE.Object3D, look: Look) => look(firstMesh(o)!)?.userData?.pictures as PictureSet | undefined;

export function imageHtml(o: THREE.Object3D, look: Look): string {
  if (!firstMesh(o)) return "";
  const set = pictures(o, look);
  const mat = look(firstMesh(o)!);
  const p = set?.place;
  const has = Boolean(set?.[uses.find((u) => u[0] === use)![2]]);
  let rows =
    `<div class="prow"><span class="lbl">Usar como</span><select class="sel" id="img-use">${uses.map(([v, l, slot]) => option(v, set?.[slot] ? `${l} (tem imagem)` : l, v === use)).join("")}</select></div>` +
    `<button class="btn wide-btn" id="img-choose">${icon("image", 14)}${has ? "Trocar a imagem" : "Usar uma imagem"}</button>` +
    `<p class="note">Ou arraste o arquivo pra cima da peça. Serve .png, .jpg e .webp.</p>`;
  if (p)
    rows +=
      `<div class="prow"><span class="lbl">Encaixe</span><select class="sel" id="img-fit">${option("whole", p.fit === "uv" ? "Na peça aberta" : "Inteira em cada lado", p.fit !== "repeat")}${option("repeat", "Repetida", p.fit === "repeat")}</select></div>` +
      (p.fit === "repeat" ? `<div class="prow"><span class="lbl">Cada uma mede (m)</span><div class="single">${num("img-size", "Tamanho de cada repetição em metros", p.size ?? 1, 0.05)}</div></div>` : "") +
      `<div class="prow"><span class="lbl">Tamanho</span><div class="single">${num("img-scale", "Tamanho da imagem", p.scale, 0.1)}</div></div>` +
      `<div class="prow"><span class="lbl">Giro (graus)</span><div class="single">${num("img-turn", "Giro da imagem em graus", p.rotation, 5)}</div></div>` +
      `<div class="prow"><span class="lbl">Deslocar</span><div class="single" style="display:flex;gap:6px">${num("img-x", "Deslocar pro lado", p.offset[0], 0.05)}${num("img-y", "Deslocar pra cima", p.offset[1], 0.05)}</div></div>` +
      (set?.map ? `<div class="prow"><span class="lbl">Partes vazias</span><select class="sel" id="img-alpha">${option("none", "Cor cheia", !mat.transparent && !mat.alphaTest)}${option("cut", "Recortar", mat.alphaTest > 0)}${option("blend", "Transparente", mat.transparent)}</select></div>` : "");
  if (set) rows += `<button class="btn wide-btn" id="img-clear">${icon("trash", 14)}Tirar as imagens</button>`;
  rows += `<button class="btn wide-btn" id="img-decal">${icon("sticker", 14)}Colar um adesivo</button><p class="note">Escolha a imagem e clique no lugar da peça onde ela vai. Bom pra logo, número e rachadura.</p>`;
  return `<div data-ptab="material"><div class="sec"><div class="sec-title">Imagem</div>${rows}</div></div>`;
}

interface Ctx {
  run: Run;
  toast(text: string, err?: boolean): void;
  select(name: string): void;
  canvas: HTMLElement;
  host: HTMLElement;
  camera: () => THREE.Camera;
  content: THREE.Object3D;
  // Material de verdade da peça, mesmo com outro modo de ver ligado.
  look: Look;
}

export function createImages(ctx: Ctx) {
  const ray = new THREE.Raycaster();
  function hitAt(x: number, y: number) {
    const r = ctx.canvas.getBoundingClientRect();
    if (x < r.left || x > r.right || y < r.top || y > r.bottom) return null;
    ray.setFromCamera(new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, 1 - ((y - r.top) / r.height) * 2), ctx.camera());
    const hit = ray.intersectObjects(ctx.content.children, true).find((h) => h.object.visible && h.object instanceof THREE.Mesh);
    return hit?.face ? { mesh: hit.object as THREE.Mesh, point: hit.point, normal: hit.face.normal.clone().transformDirection(hit.object.matrixWorld) } : null;
  }

  async function put(name: string, path: string, as = use) {
    if (await ctx.run("set_image", { name, path, use: as })) ctx.toast(`Imagem posta em ${name}`);
  }

  // Arquivo solto em cima da peça vira a cor dela.
  async function drop(path: string, x: number, y: number) {
    const hit = hitAt(x, y);
    if (!hit) return ctx.toast("Solte a imagem em cima de uma peça.", true);
    ctx.select(hit.mesh.name);
    await put(hit.mesh.name, path, "color");
  }

  // Adesivo: com a imagem escolhida, o próximo clique na peça diz o lugar.
  let waiting: string | null = null;
  function stick(path: string) {
    waiting = path;
    ctx.host.style.cursor = "copy";
    ctx.toast("Agora clique no lugar da peça onde o adesivo vai. Esc desiste.");
  }
  const stop = () => {
    waiting = null;
    ctx.host.style.cursor = "";
  };
  addEventListener("keydown", (e) => {
    if (e.key === "Escape" && waiting) stop();
  });
  // Antes da câmera e da seleção.
  ctx.host.addEventListener(
    "pointerdown",
    (e) => {
      if (!waiting || e.button !== 0 || e.target !== ctx.canvas) return;
      const hit = hitAt(e.clientX, e.clientY);
      if (!hit) return;
      e.stopImmediatePropagation();
      const piece = hit.mesh.userData.decal && hit.mesh.parent instanceof THREE.Mesh ? hit.mesh.parent : hit.mesh;
      const path = waiting;
      stop();
      const size = new THREE.Box3().setFromObject(piece).getSize(new THREE.Vector3());
      const width = Number((Math.max(size.x, size.y, size.z) * 0.35).toPrecision(2));
      void ctx.run("add_decal", { target: piece.name, path, at: hit.point.toArray(), direction: hit.normal.toArray(), size: width }).then((res) => {
        const made = /^Criado "([^"]+)"/.exec(res?.content[0]?.text ?? "")?.[1];
        if (!made) return;
        ctx.select(made);
        ctx.toast("Adesivo colado. Pra tirar, aperte X.");
      });
    },
    true,
  );

  function wire(o: THREE.Object3D, redraw: () => void) {
    const el = (id: string) => document.getElementById(id) as HTMLInputElement | null;
    if (!el("img-use")) return;
    el("img-use")!.addEventListener("change", (e) => {
      use = (e.target as HTMLSelectElement).value;
      redraw();
    });
    el("img-choose")!.addEventListener("click", async () => {
      const path = await window.creator.chooseImage();
      if (path) await put(o.name, path);
    });
    el("img-decal")!.addEventListener("click", async () => {
      const path = await window.creator.chooseImage();
      if (path) stick(path);
    });
    el("img-clear")?.addEventListener("click", () => void ctx.run("set_image", { name: o.name, path: "none", use: "all" }));
    const set = pictures(o, ctx.look);
    // O encaixe é um só pra todas as imagens da peça.
    const any = uses.find(([, , slot]) => set?.[slot])?.[0];
    const send = (args: Record<string, unknown>) => void ctx.run("set_image", { name: o.name, use: any, ...args });
    const read = (id: string) => Number(el(id)!.value) || 0;
    el("img-fit")?.addEventListener("change", (e) => send({ size: (e.target as HTMLInputElement).value === "repeat" ? 1 : 0 }));
    el("img-size")?.addEventListener("change", () => read("img-size") > 0 && send({ size: read("img-size") }));
    el("img-scale")?.addEventListener("change", () => read("img-scale") > 0 && send({ scale: read("img-scale") }));
    el("img-turn")?.addEventListener("change", () => send({ rotation: read("img-turn") }));
    for (const id of ["img-x", "img-y"]) el(id)?.addEventListener("change", () => send({ offset: [read("img-x"), read("img-y")] }));
    el("img-alpha")?.addEventListener("change", (e) => send({ transparency: (e.target as HTMLInputElement).value }));
  }

  return { wire, drop, stick, put };
}
