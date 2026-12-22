import * as THREE from "three";
import { icon } from "./icons.js";
import type { ToolResult } from "./viewer.js";

// Aba Esqueleto: prender num osso só, ou a pele inteira no esqueleto.
interface Ctx {
  content: THREE.Object3D;
  esc(s: string): string;
  run(tool: string, args: Record<string, unknown>): Promise<ToolResult | null>;
  toast(text: string, err?: boolean): void;
  play(clip: string): void;
  animate(clip: string): void;
  clips(): string[];
}

// Mesmos tipos da ferramenta add_ready_animation, com o nome que a pessoa lê.
const ready: [string, string][] = [
  ["idle", "Parado"],
  ["walk", "Andar"],
  ["run", "Correr"],
  ["jump", "Pular"],
  ["attack", "Atacar"],
  ["hurt", "Tomar dano"],
  ["fall", "Cair"],
  ["wave", "Acenar"],
  ["crouch", "Agachado"],
  ["roll", "Rolar"],
  ["swim", "Nadar"],
  ["sit", "Sentado"],
  ["aim", "Mirar"],
  ["block", "Defender"],
];
// A escolha fica entre uma seleção e outra.
const move = { speed: 1, intensity: 1 };

export const isSoft = (o: THREE.Object3D) => Boolean(o.userData.skin);

function hasBones(o: THREE.Object3D): boolean {
  let found = false;
  o.traverse((b) => (found ||= b instanceof THREE.Bone));
  return found;
}

export function rigHtml(o: THREE.Object3D, ctx: Ctx): string {
  const bones: string[] = [];
  ctx.content.traverse((b) => b instanceof THREE.Bone && bones.push(b.name));
  if (!bones.length) return "";
  const mesh = o instanceof THREE.Mesh;
  // Grupo sem esqueleto por perto (uma árvore, uma casa) não ganha a aba.
  if (!mesh && !hasBones(o) && !(o.parent && o.parent !== ctx.content && hasBones(o.parent))) return "";
  const cur = (o.userData.bone as string | undefined) ?? "";
  let html = "";
  let loose = 0;
  let soft = 0;
  o.traverse((m) => {
    if (!(m instanceof THREE.Mesh)) return;
    if (isSoft(m)) soft++;
    else if (!m.userData.bone) loose++;
  });
  if (!mesh && soft && !loose) html += `<div class="sec"><div class="sec-title">Pele</div><p class="note">Tudo certo: o corpo já dobra junto com os ossos.</p></div>`;
  else if (!(o instanceof THREE.Bone)) {
    html += `<div class="sec"><div class="sec-title">Pele</div>`;
    html += isSoft(o)
      ? `<p class="note">Esta peça dobra junto com o esqueleto ${ctx.esc(o.userData.skin.root)}.</p><button class="btn" id="p-unskin">${icon("bone", 14)}Soltar dos ossos</button>`
      : `<p class="note">${mesh ? "Faz a peça dobrar no cotovelo e no joelho, sem quebrar." : "Faz as peças deste grupo dobrarem junto com o esqueleto."}</p><button class="btn" id="p-skin">${icon("bone", 14)}Prender a pele nos ossos</button>`;
    html += `</div>`;
  }
  if (mesh && !isSoft(o)) {
    html +=
      `<div class="sec"><div class="sec-title">Peça dura</div><p class="note">Boa pra capacete, espada e armadura: segue um osso só, sem dobrar.</p><div class="prow"><span class="lbl">Osso</span><select class="sel" id="p-bone"><option value="">Solta</option>` +
      bones.map((b) => `<option ${b === cur ? "selected" : ""}>${ctx.esc(b)}</option>`).join("") +
      `</select></div></div>`;
  }
  const slider = (id: string, label: string, value: number, min: number, max: number) =>
    `<div class="prow"><span class="lbl">${label}</span><div class="slider"><input type="range" id="${id}" min="${min}" max="${max}" step="0.05" value="${value}" aria-label="${label}"><output>${value.toFixed(2)}</output></div></div>`;
  html +=
    `<div class="sec"><div class="sec-title">Animações prontas</div><p class="note">Clique numa pra pôr no personagem e ver tocando. Precisa de ossos de braço e perna.</p>` +
    `<div class="ready-list">${ready.map(([k, label]) => `<button class="btn" data-ready="${k}">${icon("play", 12)}${label}</button>`).join("")}</div>` +
    slider("p-speed", "Velocidade", move.speed, 0.25, 3) +
    slider("p-intensity", "Movimento", move.intensity, 0.2, 1.5) +
    `</div><div class="sec"><div class="sec-title">Do seu jeito</div><p class="note">Você põe o corpo em cada pose arrastando as mãos e os pés, e o app faz a passagem.</p><button class="btn wide-btn" id="p-animate">${icon("keyframe", 14)}Criar animação</button></div>`;
  return html ? `<div data-ptab="rig">${html}</div>` : "";
}

export function wireRig(o: THREE.Object3D, ctx: Ctx) {
  const by = (id: string) => document.getElementById(id);
  by("p-skin")?.addEventListener("click", async () => {
    if (await ctx.run("bind_skin", { target: o.name })) ctx.toast("Pele presa. Gire um osso ou toque uma animação pra ver dobrar.");
  });
  by("p-unskin")?.addEventListener("click", () => void ctx.run("unbind", { target: o.name }));
  by("p-animate")?.addEventListener("click", async () => {
    const taken = ctx.clips();
    let name = "animacao";
    for (let i = 2; taken.includes(name); i++) name = `animacao_${i}`;
    if (await ctx.run("edit_animation", { name, op: "set_key", target: o.name, time: 0 })) ctx.animate(name);
  });
  const bone = by("p-bone") as HTMLSelectElement | null;
  bone?.addEventListener("change", () => void (bone.value ? ctx.run("bind_to_bone", { target: o.name, bone: bone.value }) : ctx.run("unbind", { target: o.name })));
  for (const key of ["speed", "intensity"] as const) {
    const el = by(`p-${key}`) as HTMLInputElement | null;
    el?.addEventListener("input", () => {
      move[key] = Number(el.value);
      (el.nextElementSibling as HTMLOutputElement).textContent = move[key].toFixed(2);
    });
  }
  document.querySelectorAll<HTMLButtonElement>("#props [data-ready]").forEach((b) =>
    b.addEventListener("click", async () => {
      const res = await ctx.run("add_ready_animation", { target: o.name, kind: b.dataset.ready, ...move });
      const text = res?.content[0]?.text ?? "";
      const clip = /^Animação "([^"]+)"/.exec(text)?.[1];
      if (!clip) return;
      ctx.play(clip);
      const gone = /Faltaram ossos[^:]*: ([^.]+)\./.exec(text)?.[1];
      ctx.toast(gone ? `${b.textContent}: tocando. Faltaram ossos: ${gone}.` : `${b.textContent}: tocando. Pare com Espaço.`);
    }),
  );
}
