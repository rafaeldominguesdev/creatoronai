import * as THREE from "three";
import { describeAmbient, lightOf } from "./lights.js";
import { shownGeometry } from "./modifiers.js";
import { animations, describeOne, fmt, kindOf, limits, scene, sceneTotals, shownTriangles, traits, trianglesText, v3, worldBox } from "./scene.js";
import { trackParts } from "./tracks.js";

// A lista da cena que a IA recebe por padrão: peças iguais numa linha só, personagem numa linha só, grupo grande
// só com a conta. O que foge do padrão, tem defeito ou está selecionado na janela sempre ganha linha própria.

const MAX_LINES = 30;
const MIN_FOLD = 4;

const naturalStem = (name: string) => name.replace(/[._-]?\d+$/, "");
const numberOf = (name: string) => Number(/(\d+)$/.exec(name)?.[1] ?? 0);
const median = (list: number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)] ?? 0;
const plural = (n: number, one: string, many: string) => `${n.toLocaleString("pt-BR")} ${n === 1 ? one : many}`;
const pieces = (n: number) => plural(n, "peça", "peças");

// Nomes seguidos viram "a_1 a a_39"; o que sobrar além de most vira conta.
export function nameList(names: string[], most = 12): string {
  const out: string[] = [];
  for (let i = 0; i < names.length; ) {
    let j = i;
    while (j + 1 < names.length && naturalStem(names[j + 1]) === naturalStem(names[i]) && numberOf(names[j + 1]) === numberOf(names[j]) + 1) j++;
    if (j - i >= 2) {
      out.push(`${names[i]} a ${names[j]}`);
      i = j + 1;
    } else out.push(names[i++]);
  }
  return out.length > most ? `${out.slice(0, most).join(", ")} e mais ${out.length - most}` : out.join(", ");
}

const countBones = (o: THREE.Object3D) => {
  let n = 0;
  o.traverse((c) => c instanceof THREE.Bone && n++);
  return n;
};
const skeletonIn = (o: THREE.Object3D) => (o instanceof THREE.Bone ? o : o.children.find((c) => c instanceof THREE.Bone));
// Esqueleto de verdade; porta com um osso de dobradiça continua na lista normal.
const isRigged = (o: THREE.Object3D) => {
  const root = skeletonIn(o);
  return Boolean(root && countBones(root) >= MIN_FOLD);
};

interface Entry {
  objs: THREE.Object3D[];
  // Uma linha pra várias peças; sem isto, a linha normal da peça.
  line?: string;
}

class Summary {
  private boxes = new Map<THREE.Object3D, THREE.Box3>();
  private looks = new Map<THREE.Object3D, string[]>();
  private signs = new Map<THREE.Object3D, string>();
  private order = new Map<THREE.Object3D, number>();
  private folded = false;

  constructor(private selected: Set<string>) {}

  // Cada malha é medida uma vez só, mesmo dentro de vários grupos.
  box(o: THREE.Object3D): THREE.Box3 {
    let b = this.boxes.get(o);
    if (!b) {
      b = o instanceof THREE.Mesh ? worldBox(o) : new THREE.Box3();
      if (!(o instanceof THREE.Mesh)) for (const c of o.children) b.union(this.box(c));
      this.boxes.set(o, b);
    }
    return b;
  }

  look(o: THREE.Object3D): string[] {
    let list = this.looks.get(o);
    if (!list) this.looks.set(o, (list = traits(o)));
    return list;
  }

  problems(o: THREE.Object3D): string[] {
    const out: string[] = [];
    if (this.selected.has(o.name)) out.push("selecionada na janela");
    if ([...o.position.toArray(), o.rotation.x, o.rotation.y, o.rotation.z, ...o.scale.toArray()].some((n) => !Number.isFinite(n))) out.push("defeito: medida inválida");
    else if (o.scale.toArray().some((n) => n === 0)) out.push("defeito: escala zero, não aparece");
    if (o instanceof THREE.Mesh && !shownTriangles(o)) out.push("defeito: sem triângulos");
    return out;
  }
  private marked = (o: THREE.Object3D) => this.problems(o).length > 0 || this.look(o).some((t) => /não existe mais|\(atenção: /.test(t));

  // Duas peças com a mesma assinatura só diferem no nome e no lugar.
  private sign(o: THREE.Object3D): string {
    let s = this.signs.get(o);
    if (s !== undefined) return s;
    const parts = [kindOf(o), ...this.problems(o), ...this.look(o).map((t) => t.replace(/(no osso|no esqueleto) .+?(?= \(que|$)/, "$1"))];
    if (o instanceof THREE.Mesh) {
      const geo = shownGeometry(o);
      if (!geo.boundingBox) geo.computeBoundingBox();
      parts.push(String(shownTriangles(o)), v3(geo.boundingBox!.getSize(new THREE.Vector3())));
    }
    parts.push(v3(o.scale));
    for (const c of o.children) parts.push(`{${v3(c.position)}${v3(c.rotation)}${this.sign(c)}}`);
    this.signs.set(o, (s = parts.join("|")));
    return s;
  }

  // Junta as peças de um mesmo nível: primeiro as iguais, depois as do mesmo nome com variação (árvores de uma floresta).
  fold(objs: THREE.Object3D[]): Entry[] {
    const stems = new Map<string, THREE.Object3D[]>();
    const copied = new Set(objs.map((o) => naturalStem(o.name)));
    for (const o of objs) {
      // "poste2" é o original de "poste2_1", "poste2_2"...
      const stem = copied.has(o.name) ? o.name : naturalStem(o.name);
      this.order.set(o, o.name === stem ? 0 : numberOf(o.name));
      const key = `${stem}|${kindOf(o)}|${o instanceof THREE.Bone}`;
      stems.set(key, [...(stems.get(key) ?? []), o]);
    }
    const lead = new Map<THREE.Object3D, Entry>();
    const gone = new Set<THREE.Object3D>();
    const join = (members: THREE.Object3D[], loose: boolean) => {
      const made = this.describeFold(members, loose);
      if (!made) return false;
      lead.set(made.objs[0], made);
      made.objs.forEach((o) => gone.add(o));
      return true;
    };
    for (const family of stems.values()) {
      if (family.length < MIN_FOLD) continue;
      const same = new Map<string, THREE.Object3D[]>();
      for (const o of family) same.set(this.sign(o), [...(same.get(this.sign(o)) ?? []), o]);
      let strict = 0;
      for (const members of same.values()) if (members.length >= MIN_FOLD && join(members, false)) strict += members.length;
      const rest = family.filter((o) => !gone.has(o) && !this.marked(o));
      if (rest.length >= MIN_FOLD && rest.length > strict) join(rest, true);
    }
    return objs.flatMap((o) => lead.get(o) ?? (gone.has(o) ? [] : [{ objs: [o] }]));
  }

  private describeFold(all: THREE.Object3D[], loose: boolean): Entry | null {
    let objs = [...all].sort((a, b) => this.order.get(a)! - this.order.get(b)!);
    const few = Math.max(1, Math.min(8, Math.floor(objs.length * 0.2)));
    const drop = (odd: Set<THREE.Object3D>) => void (objs = objs.filter((o) => !odd.has(o)));

    const varied: string[] = [];
    let common = this.look(objs[0]);
    if (loose) {
      // Cor, textura, número de peças...: o que quase todas têm igual denuncia a que não tem.
      const facts = (o: THREE.Object3D) => {
        const m = new Map(this.look(o).map((t) => [t.split(/[ :]/)[0], t]));
        if (o.children.length) m.set("peças", pieces(countMeshes(o)));
        return m;
      };
      const known = new Map(objs.map((o) => [o, facts(o)]));
      const labels = new Set([...known.values()].flatMap((m) => [...m.keys()]));
      const odd = new Set<THREE.Object3D>();
      const shared = new Map<string, string>();
      for (const label of labels) {
        const votes = new Map<string, THREE.Object3D[]>();
        for (const o of objs) votes.set(known.get(o)!.get(label) ?? "", [...(votes.get(known.get(o)!.get(label) ?? "") ?? []), o]);
        const [value, most] = [...votes].sort((a, b) => b[1].length - a[1].length)[0];
        if (objs.length - most.length <= few) {
          if (value) shared.set(label, value);
          for (const o of objs) if (!most.includes(o)) odd.add(o);
        } else varied.push(label);
      }
      const span = (o: THREE.Object3D) => this.box(o).getSize(new THREE.Vector3()).length();
      const usual = median(objs.map(span));
      const strange = objs.filter((o) => span(o) > usual * 2.5 || span(o) < usual * 0.4);
      if (strange.length <= few) strange.forEach((o) => odd.add(o));
      drop(odd);
      common = [...shared.values()];
    }

    const place = arrange(objs, few, objs.map((o) => this.order.get(o)!), (o) => this.box(o).getSize(new THREE.Vector3()).length());
    drop(place.odd);
    if (objs.length < MIN_FOLD) return null;

    this.folded = true;
    const sizes = objs.map((o) => this.box(o)).filter((b) => !b.isEmpty()).map((b) => b.getSize(new THREE.Vector3()));
    const total = new THREE.Box3();
    objs.forEach((o) => total.union(this.box(o)));
    const [first, last] = [objs[0], objs[objs.length - 1]];
    const whole = objs.every((o, i) => !i || this.order.get(o)! - this.order.get(objs[i - 1])! === 1);
    const kind = isRigged(first) ? "personagens" : kindOf(first).replace(/^(grupo|osso)$/, "$1s");
    const alike = `${objs.length} ${kind} ${loose ? "parecidos" : "iguais"}`;
    const words = [`- ${whole ? `${first.name} a ${last.name} (${alike})` : `${alike} entre ${first.name} e ${last.name}`} ${place.text}`];
    if (sizes.length) {
      const low = sizes.reduce((a, b) => a.clone().min(b));
      const high = sizes.reduce((a, b) => a.clone().max(b));
      words.push(`cada tamanho ${v3(low)}${v3(low) === v3(high) ? "" : ` a ${v3(high)}`}`);
    }
    if (!total.isEmpty()) words.push(`todos de ${v3(total.min)} a ${v3(total.max)}`);
    words.push(...this.problems(first), ...common);
    if (varied.length) words.push(`varia ${varied.join(", ")}`);
    const tris = objs.map(countTriangles);
    const [min, max] = [Math.min(...tris), Math.max(...tris)];
    if (max) words.push(`${!loose && countMeshes(first) > 1 ? `${pieces(countMeshes(first))}, ` : ""}${min === max ? "" : `${Math.round(min).toLocaleString("pt-BR")} a `}${trianglesText(max)} cada`);
    return { objs, line: words.join(", ") };
  }

  line(entry: Entry, depth: number, open: boolean): string {
    const pad = "  ".repeat(depth);
    if (entry.line) return pad + entry.line;
    const o = entry.objs[0];
    const notes = this.problems(o).map((p) => `, ${p}`).join("");
    if (isRigged(o)) return pad + this.character(o) + notes;
    const text = describeOne(o, depth, 0, this.box(o))[0].replace(/, \d+ dentro$/, "") + notes;
    if (open || !o.children.length) return text;
    this.folded = true;
    const inside = countMeshes(o) - (o instanceof THREE.Mesh ? 1 : 0);
    return `${text}, dentro ${pieces(inside)} com ${trianglesText(countTriangles(o))}: ${nameList(o.children.map((c) => c.name), 8)}`;
  }

  private character(o: THREE.Object3D): string {
    this.folded = true;
    const root = skeletonIn(o)!;
    const parts: THREE.Mesh[] = [];
    o.traverse((c) => c instanceof THREE.Mesh && parts.push(c));
    const held = (p: THREE.Object3D): boolean => Boolean(p.userData.bone || p.userData.skin) || p instanceof THREE.Bone || (p !== o && p.parent !== null && held(p.parent));
    const free = parts.filter((p) => !held(p));
    const words = [describeOne(o, 0, 0, this.box(o))[0].replace(/, \d+ dentro$/, "").replace(/ \((grupo|osso)\) /, (_, k) => (k === "osso" ? " (esqueleto) " : " (personagem) "))];
    if (parts.length) words.push(`${pieces(parts.length)} com ${trianglesText(parts.reduce((n, p) => n + shownTriangles(p), 0))}: ${nameList(parts.map((p) => p.name), 24)}`);
    // Uma peça solta no meio das presas fica pra trás quando o personagem anda.
    if (free.length && free.length < parts.length) words.push(`não presas a osso: ${nameList(free.map((p) => p.name))}`);
    words.push(`esqueleto ${root.name} com ${countBones(root)} ossos`);
    return words.join(", ");
  }

  // O que não pode sumir dentro de um grupo fechado ou de uma linha que vale por várias.
  private hidden(entry: Entry): THREE.Object3D[] {
    const out: THREE.Object3D[] = [];
    for (const o of entry.objs) o.traverse((c) => c !== o && this.marked(c) && out.push(c));
    return out;
  }

  write(): string[] {
    interface Node {
      entry: Entry;
      depth: number;
      open: boolean;
      children: Node[];
    }
    const node = (entry: Entry, depth: number): Node => ({ entry, depth, open: false, children: [] });
    const top = this.fold(scene.children).map((e) => node(e, 0));
    let lines = top.length;
    // Abre nível por nível, os grupos menores primeiro; grupos do mesmo tamanho abrem todos ou nenhum.
    for (let level = top; level.length; level = level.filter((n) => n.open).flatMap((n) => n.children)) {
      const can = level
        .filter((n) => !n.entry.line && n.entry.objs[0].children.length && !isRigged(n.entry.objs[0]))
        .map((n) => ({ n, inside: this.fold(n.entry.objs[0].children).map((e) => node(e, n.depth + 1)) }));
      for (const size of [...new Set(can.map((c) => c.inside.length))].sort((a, b) => a - b)) {
        const batch = can.filter((c) => c.inside.length === size);
        if (lines + size * batch.length > MAX_LINES) break;
        lines += size * batch.length;
        for (const { n, inside } of batch) [n.open, n.children] = [true, inside];
      }
    }
    const out: string[] = [];
    const print = (n: Node) => {
      out.push(this.line(n.entry, n.depth, n.open));
      if (n.open) return n.children.forEach(print);
      for (const e of this.fold(this.hidden(n.entry))) out.push(`${this.line(e, n.depth + 1, false)}, dentro de ${nameList([...new Set(e.objs.map((o) => o.parent!.name))], 4)}`);
    };
    // Muita peça solta e diferente no topo: as que passam do limite viram nomes, menos as marcadas.
    const keep = new Set(top.filter((n, i) => i < MAX_LINES * 2 || n.entry.line || this.marked(n.entry.objs[0]) || this.hidden(n.entry).length));
    top.filter((n) => keep.has(n)).forEach(print);
    const rest = top.filter((n) => !keep.has(n));
    if (rest.length) {
      this.folded = true;
      out.push(`- e mais ${rest.length} soltos no topo: ${nameList(rest.map((n) => n.entry.objs[0].name), 40)}`);
    }
    return out;
  }

  get shortened() {
    return this.folded;
  }
}

function countMeshes(o: THREE.Object3D): number {
  let n = 0;
  o.traverse((c) => c instanceof THREE.Mesh && n++);
  return n;
}
function countTriangles(o: THREE.Object3D): number {
  let n = 0;
  o.traverse((c) => c instanceof THREE.Mesh && (n += shownTriangles(c)));
  return n;
}

// Como as peças estão arrumadas: fila, grade, curva ou espalhadas, e quais fogem do desenho.
function arrange(objs: THREE.Object3D[], few: number, numbers: number[], span: (o: THREE.Object3D) => number): { text: string; odd: Set<THREE.Object3D> } {
  const n = objs.length;
  const at = objs.map((o) => o.position);
  const euler = (o: THREE.Object3D) => v3(o.rotation, THREE.MathUtils.radToDeg);
  const votes = new Map<string, number>();
  for (const o of objs) votes.set(euler(o), (votes.get(euler(o)) ?? 0) + 1);
  const [turn, most] = [...votes].sort((a, b) => b[1] - a[1])[0];
  const turned = new Set(n - most <= few ? objs.filter((o) => euler(o) !== turn) : []);
  const turnText = n - most > few ? ", giros variados" : turn === "[0, 0, 0]" ? "" : `, rot ${turn}°`;
  const ends = (list: THREE.Object3D[]) => `de pos ${v3(list[0].position)} a ${v3(list[list.length - 1].position)}`;

  // Fila reta: o número do nome diz a ordem, então um buraco na numeração não atrapalha.
  const index = new Set(numbers).size === n ? numbers : objs.map((_, i) => i);
  const step = new THREE.Vector3(...([0, 1, 2] as const).map((k) => median(at.slice(1).map((p, i) => (p.getComponent(k) - at[i].getComponent(k)) / (index[i + 1] - index[i])))));
  const start = new THREE.Vector3(...([0, 1, 2] as const).map((k) => median(at.map((p, i) => p.getComponent(k) - index[i] * step.getComponent(k)))));
  if (step.length() > 1e-4) {
    const slack = Math.max(0.0015, step.length() * 0.02);
    const off = objs.filter((_, i) => start.clone().addScaledVector(step, index[i]).distanceTo(at[i]) > slack);
    if (off.length <= few) {
      const odd = new Set([...off, ...turned]);
      const row = objs.filter((o) => !odd.has(o));
      if (row.length) return { text: `em fila ${ends(row)}, passo ${v3(step)}${turnText}`, odd };
    }
  }

  // Grade: poucas coordenadas diferentes em cada eixo, repetidas.
  const lines = ([0, 1, 2] as const).map((k) => {
    const seen = new Map<number, number>();
    for (const p of at) seen.set(fmt(p.getComponent(k)), (seen.get(fmt(p.getComponent(k))) ?? 0) + 1);
    const top = Math.max(...seen.values());
    return [...seen].filter(([, c]) => c >= Math.max(2, top * 0.4)).map(([v]) => v).sort((a, b) => a - b);
  });
  const cells = lines.reduce((m, l) => m * l.length, 1);
  if (cells >= MIN_FOLD && lines.filter((l) => l.length > 1).length >= 2) {
    const off = objs.filter((o) => lines.some((l, k) => !l.includes(fmt(o.position.getComponent(k)))));
    const inside = n - off.length;
    if (off.length <= few && inside <= cells && inside >= cells * 0.85) {
      const pace = lines.map((l) => (l.length > 1 ? fmt((l[l.length - 1] - l[0]) / (l.length - 1)) : 0));
      const even = lines.every((l, k) => l.every((v, i) => Math.abs(v - l[0] - pace[k] * i) < 0.002 + pace[k] * 0.02));
      const missing = cells - inside ? `, ${plural(cells - inside, "lugar vazio", "lugares vazios")}` : "";
      return { text: `em grade ${lines.map((l) => l.length).join(" x ")} (X, Y, Z), pos de [${lines.map((l) => l[0]).join(", ")}] a [${lines.map((l) => l[l.length - 1]).join(", ")}]${even ? `, passo [${pace.join(", ")}]` : ""}${missing}${turnText}`, odd: new Set([...off, ...turned]) };
    }
  }

  // Curva: cada uma fica perto do meio das vizinhas. A que pula fora aparece como pico.
  const jump = at.map((p, i) => (i === 0 ? at[1].clone().multiplyScalar(2).sub(at[2]) : i === n - 1 ? at[n - 2].clone().multiplyScalar(2).sub(at[n - 3]) : at[i - 1].clone().add(at[i + 1]).multiplyScalar(0.5)).distanceTo(p));
  const pace = median(at.slice(1).map((p, i) => p.distanceTo(at[i])));
  const usual = median(jump);
  if (n >= 6 && pace > 1e-4 && usual < pace * 0.25) {
    const off = objs.filter((_, i) => jump[i] > Math.max(usual * 6, pace * 0.3) && jump[i] >= Math.max(jump[i - 1] ?? 0, jump[i + 1] ?? 0));
    if (off.length <= few) {
      const odd = new Set([...off, ...turned]);
      const row = objs.filter((o) => !odd.has(o));
      return { text: `em curva ${ends(row)}, uma a cada ${fmt(pace)} m${turnText}`, odd };
    }
  }

  // Espalhadas: fora do padrão é a que está muito longe das outras.
  const odd = new Set(turned);
  const far = new Set<THREE.Object3D>();
  for (const k of [0, 1, 2] as const) {
    const mid = median(at.map((p) => p.getComponent(k)));
    const reach = Math.max(6 * median(at.map((p) => Math.abs(p.getComponent(k) - mid))), 2 * median(objs.map(span)));
    for (const o of objs) if (Math.abs(o.position.getComponent(k) - mid) > reach) far.add(o);
  }
  if (far.size <= few) far.forEach((o) => odd.add(o));
  const row = objs.filter((o) => !odd.has(o));
  return { text: row.length <= 12 ? `em pos ${row.map((o) => v3(o.position)).join(" ")}${turnText}` : `espalhados${turnText}`, odd };
}

export function summarizeScene(selection: string | null): string {
  if (!scene.children.length) return "A cena está vazia.";
  scene.updateMatrixWorld(true);
  const s = new Summary(new Set(selection && selection !== "*" ? selection.split("\n") : []));
  const lines = s.write();
  const all = new THREE.Box3();
  for (const c of scene.children) all.union(s.box(c));
  lines.push("", sceneTotals(all));
  if (s.shortened) lines.push(`Resumo: o que foge do padrão ou tem defeito vem em linha própria. Detalhe: target (um grupo ou peça) ou levels 99 (a cena toda).`);
  const ambient = describeAmbient();
  if (ambient) lines.push(ambient);
  if (animations.size) {
    lines.push("", "Animações:");
    // O mesmo andar em cinco cópias do personagem é uma linha só.
    const same = new Map<string, { names: string[]; text: string }>();
    for (const clip of animations.values()) {
      const nodes = [...new Set(clip.tracks.map((t) => trackParts(t.name).node))];
      const text = `${fmt(clip.duration)}s, ${nodes.length > 4 ? `${nodes.length} ossos ou peças` : `ossos ${nodes.join(", ")}`}`;
      const key = `${clip.name}|${text}`.replace(/\d+(?=[^|]*\|)/g, "#").replace(/\|(.*?s), .*/, `|$1 ${nodes.length}`);
      same.set(key, { names: [...(same.get(key)?.names ?? []), clip.name], text: same.get(key)?.text ?? text });
    }
    for (const { names, text } of same.values()) lines.push(names.length > 1 ? `- ${names[0]} a ${names[names.length - 1]} (${names.length} iguais): ${text}` : `- ${names[0]}: ${text}`);
  }
  return lines.join("\n");
}

// Pra dizer o que o desfazer mudou sem mandar a cena de novo.
type State = Map<string, string>;
export function sceneState(): State {
  const out: State = new Map();
  scene.traverse((o) => {
    if (o === scene) return;
    const light = lightOf(o);
    out.set(o.name, [o.parent!.name, v3(o.position), v3(o.rotation), v3(o.scale), o instanceof THREE.Mesh ? o.geometry.uuid : "", ...traits(o), light ? JSON.stringify(light) : "", JSON.stringify([o.userData.lod, o.userData.paint, o.userData.skin, o.userData.uv && o.userData.uv.method])].join("|"));
  });
  for (const c of animations.values()) out.set(`animação ${c.name}`, `${c.duration}|${c.tracks.map((t) => `${t.name}${t.times.length}:${t.values.reduce((a, v) => a + v, 0)}`).join()}`);
  return out;
}

export function whatChanged(before: State): string {
  const after = sceneState();
  const back = [...after.keys()].filter((n) => !before.has(n));
  const gone = [...before.keys()].filter((n) => !after.has(n));
  const other = [...after].filter(([n, v]) => before.has(n) && before.get(n) !== v).map(([n]) => n);
  const lines = [
    [back, "Voltou à cena"],
    [gone, "Saiu da cena"],
    [other, "Mudou"],
  ] as const;
  return lines.filter(([l]) => l.length).map(([l, w]) => `${w}: ${nameList([...l], 10)}.`).join(" ");
}
