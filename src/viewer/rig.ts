import * as THREE from "three";
import { icon } from "./icons.js";
import type { ToolResult } from "./viewer.js";

// Aba Esqueleto: prender num osso só, ou a pele inteira no esqueleto.
interface Ctx {
  content: THREE.Object3D;
  esc(s: string): string;
  run(tool: string, args: Record<string, unknown>): Promise<ToolResult | null>;
  toast(text: string, err?: boolean): void;
}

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
  if (!(o instanceof THREE.Bone)) {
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
  return html ? `<div data-ptab="rig">${html}</div>` : "";
}

export function wireRig(o: THREE.Object3D, ctx: Ctx) {
  const by = (id: string) => document.getElementById(id);
  by("p-skin")?.addEventListener("click", async () => {
    if (await ctx.run("bind_skin", { target: o.name })) ctx.toast("Pele presa. Gire um osso ou toque uma animação pra ver dobrar.");
  });
  by("p-unskin")?.addEventListener("click", () => void ctx.run("unbind", { target: o.name }));
  const bone = by("p-bone") as HTMLSelectElement | null;
  bone?.addEventListener("change", () => void (bone.value ? ctx.run("bind_to_bone", { target: o.name, bone: bone.value }) : ctx.run("unbind", { target: o.name })));
}
