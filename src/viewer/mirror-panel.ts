import * as THREE from "three";
import { icon } from "./icons.js";

// Seção "Espelhar" do painel: copiar do outro lado ou deixar a peça igual dos dois lados.
type Axis = "x" | "y" | "z";
type Run = (tool: string, args: Record<string, unknown>) => Promise<{ content: { text?: string }[] } | null>;

const directions: [Axis, string][] = [
  ["x", "Pro lado"],
  ["y", "Cima e baixo"],
  ["z", "Frente e trás"],
];
const sides: Record<Axis, [string, string]> = { x: ["Direito", "Esquerdo"], y: ["De cima", "De baixo"], z: ["Da frente", "De trás"] };

// A escolha continua a mesma ao trocar de peça.
let axis: Axis = "x";
let keep: "+" | "-" = "+";

const option = (value: string, label: string, on: boolean) => `<option value="${value}" ${on ? "selected" : ""}>${label}</option>`;

export function mirrorHtml(o: THREE.Object3D): string {
  const piece = o instanceof THREE.Mesh;
  return (
    `<div data-ptab="object"><div class="sec"><div class="sec-title">Espelhar</div>` +
    `<div class="prow"><span class="lbl">Direção</span><select class="sel" id="mir-axis">${directions.map(([a, l]) => option(a, l, a === axis)).join("")}</select></div>` +
    `<button class="btn wide-btn" id="mir-copy">${icon("mirror", 14)}Copiar espelhado</button>` +
    `<p class="note">Faz outra igual, virada como num espelho. Bom pra braço, perna, asa e porta.</p>` +
    (piece
      ? `<div class="prow"><span class="lbl">Lado bom</span><select class="sel" id="mir-keep">${option("+", sides[axis][0], keep === "+")}${option("-", sides[axis][1], keep === "-")}</select></div>` +
        `<button class="btn wide-btn" id="mir-same">${icon("mirror", 14)}Deixar igual dos dois lados</button>` +
        `<p class="note">O lado bom fica como está e o outro é refeito igual a ele.</p>`
      : "") +
    `</div></div>`
  );
}

export async function mirrorCopy(name: string, dir: Axis, run: Run, select: (name: string) => void, toast: (text: string) => void) {
  const res = await run("mirror", { name, axis: dir });
  const text = res?.content[0]?.text ?? "";
  const made = /^"([^"]+)" criado/.exec(text)?.[1];
  if (!made) return;
  select(made);
  // Avisos da ferramenta (animação, ossos novos) ficam entre a primeira linha e as medidas.
  const still = /A animação não é espelhada/.test(text) ? " A animação não veio junto." : "";
  toast(`Cópia espelhada criada: ${made}.${still}`);
}

export async function mirrorSame(name: string, dir: Axis, side: "+" | "-", run: Run, toast: (text: string) => void) {
  if (await run("mirror", { name, mode: "symmetric", axis: dir, keep: side })) toast(`${name} ficou igual dos dois lados`);
}

export function wireMirror(o: THREE.Object3D, run: Run, select: (name: string) => void, toast: (text: string) => void) {
  const dir = document.getElementById("mir-axis") as HTMLSelectElement;
  const side = document.getElementById("mir-keep") as HTMLSelectElement | null;
  dir.addEventListener("change", () => {
    axis = dir.value as Axis;
    side?.querySelectorAll("option").forEach((el, i) => (el.textContent = sides[axis][i]));
  });
  side?.addEventListener("change", () => (keep = side.value as "+" | "-"));
  document.getElementById("mir-copy")!.addEventListener("click", () => void mirrorCopy(o.name, axis, run, select, toast));
  document.getElementById("mir-same")?.addEventListener("click", () => void mirrorSame(o.name, axis, keep, run, toast));
}
