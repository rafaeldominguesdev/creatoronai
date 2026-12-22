// Editar animações: quadros-chave, curva, duração, juntar, misturar, espelhar e copiar junto com o personagem.
import * as THREE from "three";
import { swapSides } from "./mirror.js";
import { animations, find, scene, skeletonFor, type Vec3 } from "./scene.js";
import { shapeNames } from "./shapes.js";
import { isDense, loops, metaOf, readKeys, rebake, sample, thin, trackName, trackParts, writeKeys, type Curve, type Keys, type Prop } from "./tracks.js";

const deg = THREE.MathUtils.degToRad;
const rad = THREE.MathUtils.radToDeg;
const r = (n: number, d = 2) => Number(n.toFixed(d));
const near = (a: number, b: number) => Math.abs(a - b) < 2e-3;

export interface KeyInput {
  bone: string;
  rotation?: Vec3;
  position?: Vec3;
  scale?: Vec3;
  shapes?: Record<string, number>;
}

export function clipNamed(name: string): THREE.AnimationClip {
  const clip = animations.get(name);
  if (!clip) throw new Error(`Não existe animação chamada "${name}". ${animations.size ? `Existem: ${[...animations.keys()].join(", ")}` : "A cena não tem animações"}`);
  return clip;
}

function freeClip(base: string): string {
  if (!animations.has(base)) return base;
  for (let i = 2; ; i++) if (!animations.has(`${base}_${i}`)) return `${base}_${i}`;
}

function newName(name: string | undefined, base: string): string {
  if (!name) return freeClip(base);
  if (animations.has(name)) throw new Error(`Já existe uma animação chamada "${name}"`);
  return name;
}

// Todos os instantes que têm quadro, de qualquer osso.
export function keyTimes(clip: THREE.AnimationClip): number[] {
  const times = clip.tracks.flatMap((t) => readKeys(clip, t).times).sort((a, b) => a - b);
  return times.filter((t, i) => i === 0 || t - times[i - 1] > 1e-3);
}

// Valor de repouso de uma trilha, quando ainda não existe quadro nenhum.
function restValue(node: string, prop: Prop, key?: string): number[] {
  const o = find(node);
  if (prop === "morphTargetInfluences") return [((o.userData.shapes ?? []) as { name: string; value: number }[]).find((s) => s.name === key)?.value ?? 0];
  return (o[prop] as THREE.Vector3).toArray() as number[];
}

function put(clip: THREE.AnimationClip, node: string, prop: Prop, key: string | undefined, time: number, value: number[], curve?: Curve) {
  const name = trackName(node, prop, key);
  const track = clip.tracks.find((t) => t.name === name);
  const k: Keys = track ? readKeys(clip, track) : { times: [], values: [], curves: [] };
  const same = k.times.findIndex((t) => near(t, time));
  // Trilha nova no meio da animação: sai do repouso, em vez de ficar parada no valor novo.
  if (!track && time > 1e-3) {
    k.times.push(0);
    k.values.push(restValue(node, prop, key));
    k.curves.push(curve ?? "smooth");
  }
  if (same >= 0) {
    k.values[same] = value;
    if (curve) k.curves[same] = curve;
  } else {
    const before = k.times.reduce((b, t, i) => (t <= time ? i : b), 0);
    k.times.push(time);
    k.values.push(value);
    k.curves.push(curve ?? k.curves[before] ?? "smooth");
  }
  writeKeys(clip, name, k);
}

export interface EditArgs {
  name: string;
  op: string;
  time?: number;
  until?: number;
  to?: number;
  bones?: string[];
  keys?: KeyInput[];
  target?: string;
  curve?: Curve;
  duration?: number;
  stretch: boolean;
  loop?: boolean;
  newName?: string;
  with?: string;
  weight: number;
  blend: number;
  tolerance: number;
}

export function editAnimation(a: EditArgs): string {
  if (a.op === "set_key") return setKey(a);
  const src = clipNamed(a.name);
  // A mudança é feita numa cópia: um erro no meio não estraga a animação.
  const clip = src.clone();
  const range = (needed = true): [number, number] => {
    if (a.time === undefined) {
      if (needed) throw new Error(`Diga o instante em time. Quadros de "${a.name}": ${listTimes(clip)}`);
      return [0, clip.duration];
    }
    return [a.time, a.until ?? a.time];
  };
  if (a.bones) for (const b of a.bones) if (!clip.tracks.some((t) => trackParts(t.name).node === b)) throw new Error(`"${b}" não se mexe em "${a.name}"`);
  const mine = (t: THREE.KeyframeTrack) => !a.bones || a.bones.includes(trackParts(t.name).node);
  // Roda uma mudança nos quadros de cada trilha escolhida e conta quantos instantes entraram.
  const each = (from: number, till: number, run: (k: Keys, inside: number[]) => Keys): number => {
    const hit = new Set<number>();
    for (const t of [...clip.tracks].filter(mine)) {
      const k = readKeys(clip, t);
      const ids = k.times.flatMap((x, i) => (x > from - 2e-3 && x < till + 2e-3 ? [i] : []));
      if (!ids.length) continue;
      ids.forEach((i) => hit.add(r(k.times[i], 3)));
      writeKeys(clip, t.name, run(k, ids));
    }
    if (!hit.size) throw new Error(`Não há quadro em ${from === till ? `${from}s` : `${from}s a ${till}s`}. Quadros de "${a.name}": ${listTimes(clip)}`);
    return hit.size;
  };
  const save = (text: string) => {
    animations.set(clip.name, clip);
    return `${text}\n${summary(clip)}`;
  };

  switch (a.op) {
    case "delete_keys": {
      const [from, till] = range();
      const n = each(from, till, (k, ids) => pick(k, k.times.map((_, i) => i).filter((i) => !ids.includes(i))));
      if (!clip.tracks.length) throw new Error("Isso apagaria a animação inteira: use delete_animation");
      return save(`${n} quadro(s) apagado(s) de "${a.name}".`);
    }
    case "move_keys":
    case "copy_keys": {
      const [from, till] = range();
      if (a.to === undefined) throw new Error("Diga pra onde em to (segundos): o primeiro quadro escolhido vai parar ali");
      const shift = a.to - from;
      if (from + shift < 0) throw new Error("O quadro não pode ficar antes do começo (0s)");
      if (till + shift > clip.duration) clip.duration = till + shift;
      const n = each(from, till, (k, ids) => {
        const moved = pick(k, ids);
        moved.times = moved.times.map((t) => t + shift);
        const rest = a.op === "move_keys" ? pick(k, k.times.map((_, i) => i).filter((i) => !ids.includes(i))) : k;
        // O que já estava no destino dá lugar ao que chegou.
        const free = pick(rest, rest.times.map((_, i) => i).filter((i) => !moved.times.some((t) => near(t, rest.times[i]))));
        return { times: [...free.times, ...moved.times], values: [...free.values, ...moved.values], curves: [...free.curves, ...moved.curves] };
      });
      return save(`${n} quadro(s) ${a.op === "move_keys" ? "movido(s)" : "copiado(s)"} pra ${r(a.to, 3)}s em "${a.name}".`);
    }
    case "set_curve": {
      if (!a.curve) throw new Error("Diga a curva: smooth (suave), linear (reta) ou step (degrau)");
      const [from, till] = range(false);
      const n = each(from, till, (k, ids) => ({ ...k, curves: k.curves.map((c, i) => (ids.includes(i) ? a.curve! : c)) }));
      return save(`Curva ${{ smooth: "suave", linear: "reta", step: "em degrau" }[a.curve]} em ${n} quadro(s) de "${a.name}".`);
    }
    case "duration": {
      if (!a.duration) throw new Error("Diga a duração nova em duration (segundos)");
      const k = a.duration / clip.duration;
      const old = clip.duration;
      const kept = clip.tracks.map((t) => ({ name: t.name, keys: readKeys(clip, t), end: sample(t, a.duration!) }));
      clip.duration = a.duration;
      for (const { name, keys, end } of kept) {
        if (a.stretch) keys.times = keys.times.map((t) => t * k);
        else if (a.duration < old) {
          const ids = keys.times.flatMap((t, i) => (t < a.duration! - 1e-3 ? [i] : []));
          const cut = keys.times.some((t) => t >= a.duration! - 1e-3);
          Object.assign(keys, pick(keys, ids));
          if (cut || !ids.length) {
            keys.times.push(a.duration);
            keys.values.push(end);
            keys.curves.push(keys.curves.at(-1) ?? "linear");
          }
        }
        writeKeys(clip, name, keys);
      }
      return save(`"${a.name}" agora dura ${r(a.duration, 3)}s${a.stretch ? " (o movimento foi esticado junto)" : a.duration < old ? " (o resto foi cortado)" : " (a pose final fica parada até o fim)"}.`);
    }
    case "loop": {
      const loop = a.loop ?? true;
      metaOf(clip).loop = loop;
      let tip = "";
      if (loop && a.blend > 0 && !clip.tracks.every((t) => close(sample(t, 0), sample(t, clip.duration)))) {
        // Pra repetir sem pulo, o fim volta pra pose do começo.
        const back = clip.duration - Math.min(a.blend, clip.duration / 2);
        for (const t of [...clip.tracks]) {
          const k = readKeys(clip, t);
          const first = sample(t, 0);
          const n = pick(k, k.times.flatMap((x, i) => (x <= back + 1e-3 || i === 0 ? [i] : [])));
          // Poucos quadros: a última pose não some, chega um pouco antes e daí volta.
          if (!isDense(k) && k.times.length > n.times.length) {
            const at = n.times.at(-1)! >= back - 1e-3 ? n.times.length - 1 : n.times.length;
            n.times[at] = back;
            n.values[at] = k.values.at(-1)!;
            n.curves[at] = "smooth";
          }
          n.times.push(clip.duration);
          n.values.push(first);
          n.curves.push("smooth");
          if (n.curves.length > 1) n.curves[n.curves.length - 2] = "smooth";
          writeKeys(clip, t.name, n);
        }
        tip = " O fim foi emendado no começo, pra não dar tranco.";
      }
      rebake(clip);
      return save(loop ? `"${a.name}" repete sem parar (na Godot ela já chega repetindo).${tip}` : `"${a.name}" toca uma vez.`);
    }
    case "rename": {
      if (!a.newName) throw new Error("Diga o nome novo em newName");
      renameClip(a.name, a.newName);
      return `Animação "${a.name}" agora se chama "${a.newName}".`;
    }
    case "duplicate":
      clip.name = newName(a.newName, a.name);
      return save(`Animação "${clip.name}" criada como cópia de "${a.name}".`);
    case "reverse": {
      for (const t of [...clip.tracks]) {
        const k = readKeys(clip, t);
        const n = k.times.length;
        writeKeys(clip, t.name, {
          times: k.times.map((_, i) => clip.duration - k.times[n - 1 - i]),
          values: [...k.values].reverse(),
          curves: k.curves.map((_, i) => (i < n - 1 ? k.curves[n - 2 - i] : k.curves[n - 1])),
        });
      }
      return save(`"${a.name}" agora vai de trás pra frente.`);
    }
    case "thin": {
      const before = keyTimes(clip).length;
      const n = thin(clip, a.tolerance);
      return save(`"${a.name}": de ${before} pra ${n} quadros-chave, com curva suave (diferença de até ${a.tolerance}°).`);
    }
    case "mirror": {
      mirrorClip(clip);
      if (a.newName) clip.name = newName(a.newName, a.name);
      return save(`"${clip.name}": esquerda e direita trocadas${a.newName ? `, a partir de "${a.name}"` : ""}.`);
    }
    case "join":
      return join(src, clipNamed(need(a.with)), a);
    case "mix":
      return mix(src, clipNamed(need(a.with)), a);
  }
  throw new Error(`Operação desconhecida: ${a.op}`);
}

const need = (v?: string) => {
  if (!v) throw new Error("Diga a outra animação em with");
  return v;
};
const pick = (k: Keys, ids: number[]): Keys => ({ times: ids.map((i) => k.times[i]), values: ids.map((i) => k.values[i]), curves: ids.map((i) => k.curves[i]) });
const close = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]) < 2e-3) || (a.length === 4 && a.every((v, i) => Math.abs(v + b[i]) < 2e-3));

export function renameClip(from: string, to: string) {
  if (animations.has(to)) throw new Error(`Já existe uma animação chamada "${to}"`);
  // Mantém a ordem da lista.
  const all = [...animations.values()];
  animations.clear();
  for (const c of all) {
    if (c.name === from) {
      const next = c.clone();
      next.name = to;
      animations.set(to, next);
    } else animations.set(c.name, c);
  }
}

// Grava quadros. Sem keys, grava a pose que a animação tem naquele instante (ou o repouso, se ela é nova).
function setKey(a: EditArgs): string {
  const time = a.time ?? 0;
  const old = animations.get(a.name);
  const clip = old ? old.clone() : new THREE.AnimationClip(a.name, a.duration ?? Math.max(1, time), []);
  if (old && time > clip.duration) clip.duration = time;
  if (!old && time > clip.duration) throw new Error(`O instante ${time}s passa da duração (${clip.duration}s)`);
  if (a.keys?.length) {
    for (const k of a.keys) {
      const o = find(k.bone);
      if (k.rotation) put(clip, o.name, "quaternion", undefined, time, new THREE.Quaternion().setFromEuler(new THREE.Euler(...(k.rotation.map(deg) as Vec3))).toArray(), a.curve);
      if (k.position) put(clip, o.name, "position", undefined, time, k.position, a.curve);
      if (k.scale) put(clip, o.name, "scale", undefined, time, k.scale, a.curve);
      for (const [shape, value] of Object.entries(k.shapes ?? {})) for (const piece of piecesWith(o, shape)) put(clip, piece, "morphTargetInfluences", shape, time, [value], a.curve);
    }
    if (!clip.tracks.length) throw new Error("Nenhum quadro com rotation, position, scale ou shapes");
  } else if (old) {
    const names = clip.tracks.map((t) => ({ ...trackParts(t.name), value: sample(t, time) })).filter((t) => !a.bones || a.bones.includes(t.node));
    for (const t of names) put(clip, t.node, t.prop, t.key, time, t.value, a.curve);
  } else {
    if (!a.target) throw new Error(`"${a.name}" não existe ainda: diga o personagem em target pra começar da pose de repouso, ou mande keys`);
    skeletonFor(a.target).traverse((b) => {
      if (b instanceof THREE.Bone) put(clip, b.name, "quaternion", undefined, time, b.quaternion.toArray(), a.curve ?? "smooth");
    });
  }
  animations.set(clip.name, clip);
  return `${old ? "Quadro gravado" : `Animação "${clip.name}" criada, com quadro`} em ${r(time, 3)}s.\n${summary(clip)}`;
}

// Expressão pedida no personagem inteiro vale pra todas as peças que têm aquela forma.
export function piecesWith(o: THREE.Object3D, shape: string): string[] {
  const out: string[] = [];
  const known = new Set<string>();
  o.traverse((m) => {
    const names = shapeNames(m);
    names.forEach((n) => known.add(n));
    if (names.includes(shape)) out.push(m.name);
  });
  if (!out.length) throw new Error(`"${o.name}" não tem a forma "${shape}"${known.size ? `. Tem: ${[...known].join(", ")}` : ". Crie com shape_key"}`);
  return out;
}

const listTimes = (clip: THREE.AnimationClip) => {
  const t = keyTimes(clip).map((x) => r(x, 3));
  return t.length > 24 ? `${t.slice(0, 20).join(", ")}... (${t.length} quadros)` : t.join(", ");
};
export function summary(clip: THREE.AnimationClip): string {
  const nodes = new Set(clip.tracks.map((t) => trackParts(t.name).node));
  return `"${clip.name}": ${r(clip.duration, 3)}s, ${loops(clip) ? "repete" : "toca uma vez"}, ${nodes.size} ${nodes.size === 1 ? "osso ou peça" : "ossos ou peças"}, quadros em ${listTimes(clip)}.`;
}

// Leitura pra IA: sem bones, o resumo; com eles, cada quadro com o valor e a curva.
export function describeAnimation(name: string, bones?: string[], from = 0, until = Infinity): string {
  const clip = clipNamed(name);
  const lines = [summary(clip)];
  if (!bones) {
    const per = new Map<string, string[]>();
    for (const t of clip.tracks) {
      const { node, prop, key } = trackParts(t.name);
      const what = { quaternion: "gira", position: "anda", scale: "muda de tamanho", morphTargetInfluences: `forma ${key}` }[prop];
      per.set(node, [...(per.get(node) ?? []), `${what} (${readKeys(clip, t).times.length})`]);
    }
    for (const [n, list] of per) lines.push(`- ${n}: ${list.join(", ")}`);
    if (clip.tracks.some((t) => isDense(readKeys(clip, t)))) lines.push("Tem quadro demais pra editar à mão: use op thin antes.");
    return lines.join("\n");
  }
  for (const b of bones) {
    const tracks = clip.tracks.filter((t) => trackParts(t.name).node === b);
    if (!tracks.length) lines.push(`- ${b}: não se mexe nesta animação`);
    for (const t of tracks) {
      const { prop, key } = trackParts(t.name);
      const k = readKeys(clip, t);
      const rows = k.times.flatMap((time, i) => {
        if (time < from - 1e-3 || time > until + 1e-3) return [];
        const v = prop === "quaternion" ? eulerOf(k.values[i]) : k.values[i].map((n) => r(n, 3));
        return [`${r(time, 3)}s [${v.join(", ")}] ${{ smooth: "suave", linear: "reta", step: "degrau" }[k.curves[i]]}`];
      });
      lines.push(`- ${b}, ${{ quaternion: "giro", position: "posição", scale: "escala", morphTargetInfluences: `forma ${key}` }[prop]}: ${rows.join("; ")}`);
    }
  }
  return lines.join("\n");
}
const eulerOf = (q: number[]) => {
  const e = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().fromArray(q));
  return [e.x, e.y, e.z].map((n) => r(rad(n), 1));
};

// Uma depois da outra. A passagem mistura o fim da primeira com o começo da segunda.
function join(a: THREE.AnimationClip, b: THREE.AnimationClip, args: EditArgs): string {
  const blend = Math.min(args.blend, a.duration * 0.9, b.duration * 0.9);
  const start = a.duration - blend;
  const out = new THREE.AnimationClip(newName(args.newName, `${a.name}_${b.name}`), start + b.duration, []);
  for (const name of new Set([...a.tracks, ...b.tracks].map((t) => t.name))) {
    const { node, prop, key } = trackParts(name);
    const [ta, tb] = [a, b].map((c) => c.tracks.find((t) => t.name === name));
    const rest = restValue(node, prop, key);
    const k: Keys = { times: [], values: [], curves: [] };
    const add = (t: number, v: number[], c: Curve) => (k.times.push(t), k.values.push(v), k.curves.push(c));
    const first = ta ? readKeys(a, ta) : { times: [0], values: [rest], curves: ["linear" as Curve] };
    const second = tb ? readKeys(b, tb) : { times: [0], values: [rest], curves: ["linear" as Curve] };
    first.times.forEach((t, i) => t < start - 1e-3 && add(t, first.values[i], first.curves[i]));
    const steps = Math.max(1, Math.round(blend * 30));
    for (let i = 0; i <= steps; i++) {
      const t = (blend * i) / steps;
      const w = blend > 0 ? (i / steps) ** 2 * (3 - (2 * i) / steps) : 1;
      add(start + t, blendValue(prop, ta ? sample(ta, start + t) : rest, tb ? sample(tb, t) : rest, w), "linear");
    }
    second.times.forEach((t, i) => t > blend + 1e-3 && add(start + t, second.values[i], second.curves[i]));
    // A saída da emenda segue a curva que a segunda tinha ali.
    writeKeys(out, name, k);
  }
  animations.set(out.name, out);
  return `Animação "${out.name}" criada: "${a.name}" e depois "${b.name}"${blend ? `, com ${r(blend, 2)}s de passagem` : ""}.\n${summary(out)}`;
}

function blendValue(prop: Prop, a: number[], b: number[], w: number): number[] {
  if (prop !== "quaternion") return a.map((v, i) => v + (b[i] - v) * w);
  return new THREE.Quaternion().fromArray(a).slerp(new THREE.Quaternion().fromArray(b), w).toArray();
}

// Duas ao mesmo tempo: meio-termo entre elas, ou a segunda só numa parte do corpo.
function mix(a: THREE.AnimationClip, b: THREE.AnimationClip, args: EditArgs): string {
  let part: Set<string> | null = null;
  if (args.bones) {
    part = new Set();
    for (const n of args.bones) find(n).traverse((o) => part!.add(o.name));
  }
  const w = args.weight;
  const time = part ? a.duration : a.duration + (b.duration - a.duration) * w;
  const out = new THREE.AnimationClip(newName(args.newName, `${a.name}_${b.name}`), time, []);
  const frames = Math.max(8, Math.round(time * 30));
  for (const name of new Set([...a.tracks, ...b.tracks].map((t) => t.name))) {
    const { node, prop, key } = trackParts(name);
    const [ta, tb] = [a, b].map((c) => c.tracks.find((t) => t.name === name));
    const mine = !part || part.has(node) ? w : 0;
    if (!mine && !ta) continue;
    if (!mine && ta) {
      writeKeys(out, name, readKeys(a, ta));
      continue;
    }
    const rest = restValue(node, prop, key);
    const times = Array.from({ length: frames + 1 }, (_, i) => (time * i) / frames);
    const values = times.map((_, i) => blendValue(prop, ta ? sample(ta, (a.duration * i) / frames) : rest, tb ? sample(tb, (b.duration * i) / frames) : rest, mine));
    const still = values.every((v) => close(v, values[0]));
    writeKeys(out, name, still ? { times: [0, time], values: [values[0], values[0]], curves: ["linear", "linear"] } : { times, values, curves: times.map(() => "linear") });
  }
  animations.set(out.name, out);
  const how = part ? `"${b.name}" em ${args.bones!.join(", ")} (e no que está dentro), "${a.name}" no resto` : `${Math.round((1 - w) * 100)}% de "${a.name}" com ${Math.round(w * 100)}% de "${b.name}"`;
  return `Animação "${out.name}" criada: ${how}.\n${summary(out)}`;
}

// Espelho de uma pose, osso por osso: o que o da esquerda fazia, o da direita passa a fazer.
interface Side {
  // Giro de repouso do osso e do pai no espaço do personagem, e o lugar de repouso em relação ao pai.
  own: THREE.Quaternion;
  up: THREE.Quaternion;
  at: THREE.Vector3;
}
const flipQ = (q: THREE.Quaternion, axis: number) => {
  const v = [q.x, q.y, q.z].map((n, i) => (i === axis ? n : -n));
  return new THREE.Quaternion(v[0], v[1], v[2], q.w);
};
function sideOf(o: THREE.Object3D, frame: THREE.Quaternion): Side {
  const turn = (x: THREE.Object3D | null) => frame.clone().multiply(x ? x.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion());
  return { own: turn(o), up: turn(o.parent), at: o.position.clone() };
}
function mirrorValue(prop: Prop, v: number[], from: Side, to: Side, axis: number): number[] {
  if (prop === "quaternion") {
    const local = from.up.clone().multiply(new THREE.Quaternion().fromArray(v)).multiply(from.own.clone().invert());
    return to.up.clone().invert().multiply(flipQ(local, axis)).multiply(to.own).normalize().toArray();
  }
  if (prop === "position") {
    const move = new THREE.Vector3().fromArray(v).sub(from.at).applyQuaternion(from.up);
    move.setComponent(axis, -move.getComponent(axis));
    return move.applyQuaternion(to.up.clone().invert()).add(to.at).toArray();
  }
  return v;
}

function mirrorClip(clip: THREE.AnimationClip) {
  scene.updateMatrixWorld(true);
  const nodes = [...new Set(clip.tracks.map((t) => trackParts(t.name).node))].filter((n) => scene.getObjectByName(n));
  // Cada personagem tem a própria frente; o meio dele é o do grupo.
  const frames = new Map<string, THREE.Quaternion>();
  const frameOf = (o: THREE.Object3D) => {
    let top = o;
    while (top.parent instanceof THREE.Bone) top = top.parent;
    const holder = top.parent ?? scene;
    let q = frames.get(holder.uuid);
    if (!q) frames.set(holder.uuid, (q = holder.getWorldQuaternion(new THREE.Quaternion()).multiply(facing(top, holder)).invert()));
    return q;
  };
  const twin = new Map<string, string>();
  for (const n of nodes) {
    const o = find(n);
    const other = scene.getObjectByName(swapSides(n));
    if (other && other !== o) {
      twin.set(n, other.name);
      continue;
    }
    // Sem lado no nome: procura o osso irmão no lugar espelhado.
    twin.set(n, n);
    if (!(o instanceof THREE.Bone)) continue;
    const q = frameOf(o);
    const root = topBone(o);
    const mid = root.getWorldPosition(new THREE.Vector3());
    const spot = (x: THREE.Object3D) => x.getWorldPosition(new THREE.Vector3()).sub(mid).applyQuaternion(q);
    const want = spot(o);
    if (Math.abs(want.x) < 1e-3) continue;
    want.x *= -1;
    let best = Infinity;
    root.traverse((x) => {
      const d = spot(x).distanceTo(want);
      if (x instanceof THREE.Bone && x !== o && d < Math.min(best, Math.abs(want.x) * 0.25)) [best] = [d, twin.set(n, x.name)];
    });
  }
  const list = clip.tracks.map((t) => ({ ...trackParts(t.name), name: t.name, keys: readKeys(clip, t) }));
  for (const t of list) writeKeys(clip, t.name, { times: [], values: [], curves: [] });
  for (const { node, prop, key, keys } of list) {
    const to = twin.get(node);
    if (!to) continue;
    const [a, b] = [find(node), find(to)];
    const [sa, sb] = [sideOf(a, frameOf(a)), sideOf(b, frameOf(b))];
    const shape = key === undefined ? undefined : (() => {
      const other = swapSides(key);
      return shapeNames(b).includes(other) ? other : key;
    })();
    writeKeys(clip, trackName(to, prop, shape), { ...keys, values: keys.values.map((v) => mirrorValue(prop, v, sa, sb, 0)) });
  }
}
const topBone = (o: THREE.Object3D) => {
  let t = o;
  while (t.parent instanceof THREE.Bone) t = t.parent;
  return t;
};
// Pra onde o personagem olha dentro do grupo dele: um par de ossos com lado no nome diz onde é a esquerda.
function facing(top: THREE.Object3D, holder: THREE.Object3D): THREE.Quaternion {
  const inv = holder.matrixWorld.clone().invert();
  const across = new THREE.Vector3();
  top.traverse((b) => {
    const other = swapSides(b.name);
    if (other === b.name || across.length() > 0.02) return;
    const o = scene.getObjectByName(other);
    if (!o || topBone(o) !== top) return;
    const left = /(^|[^a-z])(l|left|esq|esquerd[ao]|e)($|[^a-z])|Left|Esq/i.test(b.name);
    const spot = (x: THREE.Object3D) => x.getWorldPosition(new THREE.Vector3()).applyMatrix4(inv);
    across.copy(spot(b)).sub(spot(o)).multiplyScalar(left ? 1 : -1).setY(0);
  });
  const yaw = across.length() > 1e-6 ? Math.atan2(-across.z, across.x) : 0;
  return new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
}

// Leva as animações do original pros nomes da cópia. Animação que é toda dele vira uma nova; se ele é só
// uma parte (um braço), a mesma animação ganha as trilhas da cópia.
export function copyClips(renamed: Map<string, string>, from: string, to: string, change?: { axis: number; frame: THREE.Quaternion }): string[] {
  const made: string[] = [];
  const clean = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, "_");
  if (change) scene.updateMatrixWorld(true);
  const src = scene.getObjectByName(from);
  const inside = (n: string) => !(src instanceof THREE.Bone) && Boolean(src?.getObjectByName(n));
  for (const clip of [...animations.values()]) {
    const mine = clip.tracks.filter((t) => renamed.has(trackParts(t.name).node));
    if (!mine.length) continue;
    const next = clip.clone();
    const extra = mine.flatMap((t) => {
      const p = trackParts(t.name);
      const node = renamed.get(p.node)!;
      if (node === p.node) return [];
      const keys = readKeys(clip, t);
      if (change && p.prop !== "morphTargetInfluences") {
        const [a, b] = [find(p.node), find(node)];
        const [sa, sb] = [sideOf(a, change.frame), sideOf(b, change.frame)];
        keys.values = keys.values.map((v) => mirrorValue(p.prop, v, sa, sb, change.axis));
      }
      return [{ name: trackName(node, p.prop, p.key), keys }];
    });
    if (!extra.length) continue;
    const whole = mine.length === clip.tracks.length && mine.every((t) => inside(trackParts(t.name).node));
    if (whole) {
      next.tracks = [];
      next.userData = { ...next.userData, keys: {} };
      const base = clean(clip.name.startsWith(`${clean(from)}_`) ? clip.name.slice(clean(from).length + 1) : clip.name);
      next.name = freeClip(`${clean(to)}_${base}`);
    }
    for (const e of extra) writeKeys(next, e.name, e.keys);
    animations.set(next.name, next);
    made.push(next.name);
  }
  return made;
}
