import {
  addAnimation,
  addBone,
  addDetail,
  addGroup,
  addShape,
  animations,
  bindToBone,
  extrudeFaces,
  freeName,
  seatPart,
  setTexture,
  subdivideMesh,
  type ShapeSpec,
  type Vec3,
} from "./scene.js";
import { metaOf } from "./tracks.js";
import { buildPerson, personDefaults, type PersonLook } from "./person.js";

// Modelos prontos: receitas feitas com as mesmas funções das ferramentas.
// Cada um vira um grupo com o nome pedido (ou um nome livre) e as peças dentro.

interface Ctx {
  base: string;
  rand: () => number;
  part: (suffix: string) => string;
  look?: Partial<PersonLook>;
}

type Mat = { color: string; metalness?: number; roughness?: number; flat?: boolean; emissive?: string };

function shape(ctx: Ctx, suffix: string, spec: Record<string, unknown>, mat: Mat, t: { position?: Vec3; rotation?: Vec3; scale?: Vec3 } = {}, parent?: string): string {
  const name = ctx.part(suffix);
  addShape({
    name,
    shape: spec as unknown as ShapeSpec,
    material: { color: mat.color, metalness: mat.metalness ?? 0, roughness: mat.roughness ?? 0.85, flat: mat.flat ?? true, emissive: mat.emissive },
    parent: parent ?? ctx.base,
    ...t,
  });
  return name;
}

function texture(name: string, kind: string, color: string, color2: string, scale = 1, bump = 1, seed = 1) {
  setTexture(name, { kind, color, color2, scale, bump, seed });
}

const box = (width: number, height: number, depth: number) => ({ type: "box", width, height, depth });
const cyl = (radiusTop: number, radiusBottom: number, height: number, segments = 12) => ({ type: "cylinder", radiusTop, radiusBottom, height, segments });
const sphere = (radius: number, segments = 12) => ({ type: "sphere", radius, segments });

const recipes: Record<string, { label: string; build: (ctx: Ctx) => Promise<void> | void }> = {
  tree: {
    label: "Árvore",
    build: async (ctx) => {
      const h = 1.8 + ctx.rand() * 0.6;
      const trunk = shape(ctx, "tronco", cyl(0.13, 0.22, h, 9), { color: "#6b4a2f" }, { position: [0, h / 2, 0] });
      texture(trunk, "wood", "#7a5535", "#3e2817", 0.35, 1.5, 3);
      const blobs: [number, Vec3][] = [
        [0.95, [0, h + 0.35, 0]],
        [0.7, [0.55, h + 0.05, 0.2]],
        [0.65, [-0.5, h + 0.15, -0.25]],
      ];
      for (const [i, [r, p]] of blobs.entries()) {
        const leaf = shape(ctx, `copa_${i}`, sphere(r, 10), { color: "#4f7f34" }, { position: p });
        await subdivideMesh(leaf, 1, true);
        await addDetail(leaf, r * 0.16, 1.6, 4, Math.floor(ctx.rand() * 1000));
        texture(leaf, "grass", "#5f8f3a", "#2f5a20", 0.5, 1.2, i + 1);
      }
    },
  },
  pine: {
    label: "Pinheiro",
    build: (ctx) => {
      const trunk = shape(ctx, "tronco", cyl(0.09, 0.14, 1.2, 8), { color: "#5d3f26" }, { position: [0, 0.6, 0] });
      texture(trunk, "wood", "#6d4a2c", "#35210f", 0.3, 1.5);
      const layers: [number, number, number][] = [
        [1.05, 1.3, 1.35],
        [0.82, 1.15, 2.0],
        [0.58, 1.0, 2.6],
      ];
      for (const [i, [r, hh, y]] of layers.entries()) {
        shape(ctx, `folhas_${i}`, { type: "cone", radius: r, height: hh, segments: 8 }, { color: ["#2f5d36", "#356a3c", "#3c7643"][i] }, { position: [0, y, 0], rotation: [0, ctx.rand() * 45, 0] });
      }
    },
  },
  rock: {
    label: "Pedra",
    build: async (ctx) => {
      const r = shape(ctx, "pedra", sphere(0.5, 12), { color: "#8b8d90" }, {
        position: [0, 0.35, 0],
        scale: [1 + ctx.rand() * 0.5, 0.6 + ctx.rand() * 0.3, 0.9 + ctx.rand() * 0.4],
        rotation: [0, ctx.rand() * 360, 0],
      });
      await subdivideMesh(r, 2, true);
      await addDetail(r, 0.09, 2.2, 5, Math.floor(ctx.rand() * 1000));
      seatPart(r, -0.03);
      texture(r, "stone", "#a3a39e", "#5b5c60", 0.6, 1.4, Math.floor(ctx.rand() * 50));
    },
  },
  bush: {
    label: "Arbusto",
    build: async (ctx) => {
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2 + ctx.rand();
        const b = shape(ctx, `folhas_${i}`, sphere(0.32 + ctx.rand() * 0.12, 8), { color: "#4a7a32" }, { position: [Math.cos(a) * 0.22, 0.3, Math.sin(a) * 0.22] });
        await subdivideMesh(b, 1, true);
        await addDetail(b, 0.06, 3, 3, i + Math.floor(ctx.rand() * 100));
        texture(b, "grass", "#5a8c38", "#2c5320", 0.4, 1, i + 4);
      }
    },
  },
  house: {
    label: "Casa",
    build: async (ctx) => {
      const walls = shape(ctx, "paredes", box(3, 2.2, 2.6), { color: "#c9b08a" }, { position: [0, 1.1, 0] });
      texture(walls, "planks", "#b9925f", "#5c3d1e", 1.2, 1.2);
      const roof = shape(ctx, "telhado", { type: "extrude", points: [[-1.75, 0], [1.75, 0], [0, 1.3]], depth: 3, bevel: 0 }, { color: "#8a3b2e" }, { position: [0, 2.2, 0] });
      texture(roof, "tiles", "#9a4232", "#5e231a", 0.6, 1.5);
      const door = shape(ctx, "porta", box(0.8, 1.6, 0.08), { color: "#5a3a20" }, { position: [0, 0.8, 1.32] });
      texture(door, "planks", "#6e4826", "#3a2410", 0.8);
      shape(ctx, "macaneta", sphere(0.04, 8), { color: "#d8b25a", metalness: 0.8, roughness: 0.3 }, { position: [0.28, 0.8, 1.38] });
      for (const x of [-0.95, 0.95]) {
        const w = shape(ctx, `janela_${x > 0 ? "d" : "e"}`, box(0.6, 0.6, 0.12), { color: "#2b4a63", metalness: 0.2, roughness: 0.15 }, { position: [x, 1.3, 1.31] });
        await extrudeFaces(w, { direction: [0, 0, 1], angle: 10 }, -0.04, 0.82);
      }
      const chimney = shape(ctx, "chamine", box(0.35, 1, 0.35), { color: "#8a8580" }, { position: [0.8, 2.9, -0.5] });
      texture(chimney, "brick", "#8d8a85", "#55524e", 0.6);
    },
  },
  crate: {
    label: "Caixote",
    build: (ctx) => {
      const c = shape(ctx, "caixa", box(0.8, 0.8, 0.8), { color: "#a7794a" }, { position: [0, 0.4, 0] });
      texture(c, "planks", "#b68551", "#5a3b1d", 0.8, 1.2);
      for (const x of [-1, 1]) for (const z of [-1, 1]) {
        shape(ctx, `quina_${x}_${z}`.replace(/-/g, "m"), box(0.09, 0.82, 0.09), { color: "#5a3c22" }, { position: [x * 0.37, 0.4, z * 0.37] });
      }
    },
  },
  barrel: {
    label: "Barril",
    build: (ctx) => {
      const b = shape(ctx, "corpo", { type: "lathe", points: [[0, 0], [0.3, 0], [0.35, 0.22], [0.37, 0.45], [0.35, 0.68], [0.3, 0.9], [0, 0.9]], segments: 16 }, { color: "#8f6235", flat: false });
      texture(b, "planks", "#9a6a3a", "#4e321a", 0.45, 1.3);
      for (const [i, y] of [0.16, 0.74].entries()) {
        shape(ctx, `aro_${i}`, { type: "torus", radius: 0.345, tube: 0.018, radialSegments: 6, tubularSegments: 24 }, { color: "#4a4d52", metalness: 0.8, roughness: 0.4 }, { position: [0, y, 0], rotation: [90, 0, 0] });
      }
    },
  },
  chest: {
    label: "Baú",
    build: (ctx) => {
      const W = 0.8;
      const H = 0.42;
      const D = 0.5;
      const body = shape(ctx, "corpo", box(W, H, D), { color: "#8b5a2b" }, { position: [0, H / 2, 0] });
      texture(body, "planks", "#a06c3a", "#4c2f15", 0.5, 1.2);
      for (const x of [-0.25, 0.25]) shape(ctx, `faixa_${x > 0 ? "d" : "e"}`, box(0.05, H + 0.01, D + 0.02), { color: "#3a3d42", metalness: 0.8, roughness: 0.45 }, { position: [x, H / 2, 0] });
      const lid = ctx.part("tampa");
      addGroup({ name: lid, parent: ctx.base });
      const arc: [number, number][] = [];
      for (let i = 0; i <= 8; i++) {
        const a = Math.PI - (i / 8) * Math.PI;
        arc.push([Math.cos(a) * (D / 2), Math.sin(a) * 0.16]);
      }
      const top = shape(ctx, "tampa_madeira", { type: "extrude", points: arc, depth: W, bevel: 0 }, { color: "#8b5a2b" }, { rotation: [0, 90, 0], position: [0, H, 0] }, lid);
      texture(top, "planks", "#a06c3a", "#4c2f15", 0.5, 1.2);
      shape(ctx, "fechadura", box(0.1, 0.12, 0.03), { color: "#e8b84a", metalness: 0.9, roughness: 0.3 }, { position: [0, H - 0.02, D / 2 + 0.012] }, lid);
      const bone = boneName(ctx, "hinge");
      addBone({ name: bone, parent: ctx.base, position: [0, H, -D / 2] });
      bindToBone(lid, bone);
      addAnimation({
        name: clipName(ctx, "open"),
        duration: 1.2,
        tracks: [{ bone, keyframes: [{ time: 0, rotation: [0, 0, 0] }, { time: 0.7, rotation: [-112, 0, 0] }, { time: 0.85, rotation: [-100, 0, 0] }, { time: 1.2, rotation: [-105, 0, 0] }] }],
      });
    },
  },
  torch: {
    label: "Tocha",
    build: (ctx) => {
      const h = shape(ctx, "cabo", cyl(0.03, 0.04, 0.6, 8), { color: "#5a3a20" }, { position: [0, 0.3, 0] });
      texture(h, "wood", "#6b4524", "#2f1d0d", 0.15, 1.5);
      shape(ctx, "suporte", cyl(0.065, 0.045, 0.1, 8), { color: "#3d4045", metalness: 0.8, roughness: 0.45 }, { position: [0, 0.64, 0] });
      shape(ctx, "chama", { type: "cone", radius: 0.055, height: 0.2, segments: 7 }, { color: "#ffb03a", roughness: 0.4, emissive: "#ff7a1a" }, { position: [0, 0.79, 0] });
      shape(ctx, "miolo", { type: "cone", radius: 0.03, height: 0.12, segments: 6 }, { color: "#fff1b8", roughness: 0.4, emissive: "#ffd070" }, { position: [0, 0.76, 0] });
    },
  },
  fence: {
    label: "Cerca",
    build: (ctx) => {
      for (const [i, x] of [-1, 0, 1].entries()) {
        const p = shape(ctx, `poste_${i}`, box(0.1, 1, 0.1), { color: "#8a6a45" }, { position: [x, 0.5, 0] });
        texture(p, "wood", "#94704a", "#4a3520", 0.4, 1.2, i);
      }
      for (const [i, y] of [0.38, 0.78].entries()) {
        const r = shape(ctx, `travessa_${i}`, box(2.2, 0.09, 0.05), { color: "#9a7650" }, { position: [0, y, 0.07] });
        texture(r, "wood", "#9e7a52", "#4e3822", 0.6, 1.2, i + 5);
      }
    },
  },
  sword: {
    label: "Espada",
    build: (ctx) => {
      const steel = { color: "#c8ccd4", metalness: 0.9, roughness: 0.3 };
      shape(ctx, "lamina", { type: "extrude", points: [[-0.045, 0], [0.045, 0], [0.045, 0.7], [0, 0.82], [-0.045, 0.7]], depth: 0.018, bevel: 0.004 }, steel, { position: [0, 0.03, 0] });
      shape(ctx, "guarda", box(0.26, 0.035, 0.05), { color: "#d9a441", metalness: 0.8, roughness: 0.35 });
      const grip = shape(ctx, "cabo", cyl(0.02, 0.024, 0.16, 6), { color: "#4a2c1a" }, { position: [0, -0.095, 0] });
      texture(grip, "fabric", "#5a3521", "#2e1a0e", 0.08, 1.5);
      shape(ctx, "pomo", sphere(0.032, 6), { color: "#d9a441", metalness: 0.8, roughness: 0.35 }, { position: [0, -0.19, 0] });
    },
  },
  shield: {
    label: "Escudo",
    build: (ctx) => {
      const d = shape(ctx, "disco", cyl(0.42, 0.42, 0.05, 20), { color: "#8b2f2b" }, { rotation: [90, 0, 0], position: [0, 0.45, 0] });
      texture(d, "planks", "#9a3a32", "#4e1a16", 0.35, 1.2);
      shape(ctx, "aro", { type: "torus", radius: 0.42, tube: 0.03, radialSegments: 6, tubularSegments: 28 }, { color: "#b9bec6", metalness: 0.9, roughness: 0.3 }, { position: [0, 0.45, 0] });
      shape(ctx, "umbo", sphere(0.1, 10), { color: "#d9a441", metalness: 0.85, roughness: 0.3 }, { position: [0, 0.45, 0.03], scale: [1, 1, 0.6] });
    },
  },
  mushroom: {
    label: "Cogumelo",
    build: (ctx) => {
      shape(ctx, "talo", { type: "lathe", points: [[0, 0], [0.07, 0], [0.055, 0.15], [0.06, 0.28], [0, 0.28]], segments: 12 }, { color: "#efe6d2", flat: false });
      shape(ctx, "chapeu", { type: "lathe", points: [[0, 0.42], [0.12, 0.4], [0.22, 0.33], [0.26, 0.26], [0.0, 0.26]], segments: 16 }, { color: "#c23b2f", roughness: 0.55, flat: false });
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + ctx.rand();
        const r = 0.12 + ctx.rand() * 0.06;
        // Altura do chapéu naquele raio, pra pinta ficar meio pra fora.
        shape(ctx, `pinta_${i}`, sphere(0.018 + ctx.rand() * 0.012, 8), { color: "#f6f1e6", flat: false }, { position: [Math.cos(a) * r, 0.4 - (r - 0.12) * 0.7, Math.sin(a) * r], scale: [1, 0.6, 1] });
      }
    },
  },
  terrain: {
    label: "Terreno",
    build: async (ctx) => {
      const t = shape(ctx, "chao", { type: "plane", width: 12, depth: 12, segments: 96 }, { color: "#5d8a3a", flat: false });
      await addDetail(t, 0.9, 0.12, 5, Math.floor(ctx.rand() * 1000));
      texture(t, "grass", "#6a9a40", "#3a5f24", 1.5, 1, Math.floor(ctx.rand() * 50));
    },
  },
  character: {
    label: "Personagem",
    build: (ctx) => {
      const skin = "#e0b48a";
      const shirt = "#3d6fb0";
      const pants = "#2f3a4a";
      const parts: [string, Vec3, Vec3, string, string][] = [
        ["torso", [0.4, 0.55, 0.22], [0, 1.25, 0], shirt, "spine"],
        ["cabeca", [0.26, 0.28, 0.26], [0, 1.68, 0], skin, "neck"],
        ["braco_e", [0.11, 0.52, 0.11], [0.27, 1.2, 0], shirt, "shoulder_l"],
        ["braco_d", [0.11, 0.52, 0.11], [-0.27, 1.2, 0], shirt, "shoulder_r"],
        ["perna_e", [0.15, 0.85, 0.15], [0.1, 0.475, 0], pants, "leg_l"],
        ["perna_d", [0.15, 0.85, 0.15], [-0.1, 0.475, 0], pants, "leg_r"],
      ];
      const bones: Record<string, string> = {};
      for (const b of ["hips", "spine", "neck", "shoulder_l", "shoulder_r", "leg_l", "leg_r"]) bones[b] = boneName(ctx, b);
      addBone({ name: bones.hips, parent: ctx.base, position: [0, 0.9, 0] });
      addBone({ name: bones.spine, parent: bones.hips, position: [0, 0.15, 0] });
      addBone({ name: bones.neck, parent: bones.spine, position: [0, 0.47, 0] });
      addBone({ name: bones.shoulder_l, parent: bones.spine, position: [0.27, 0.4, 0] });
      addBone({ name: bones.shoulder_r, parent: bones.spine, position: [-0.27, 0.4, 0] });
      addBone({ name: bones.leg_l, parent: bones.hips, position: [0.1, 0, 0] });
      addBone({ name: bones.leg_r, parent: bones.hips, position: [-0.1, 0, 0] });
      for (const [n, [w, hh, d], p, color, bone] of parts) {
        const part = shape(ctx, n, box(w, hh, d), { color, roughness: 0.8 }, { position: p });
        if (n === "torso" || n.startsWith("braco")) texture(part, "fabric", shirt, "#2a4f82", 0.2, 0.8);
        if (n.startsWith("perna")) texture(part, "fabric", pants, "#1e2630", 0.2, 0.8);
        bindToBone(part, bones[bone]);
      }
      const swing = (amp: number) => [0, 0.25, 0.5, 0.75, 1].map((time, i) => ({ time, rotation: [[0, amp, 0, -amp, 0][i], 0, 0] as Vec3 }));
      metaOf(addAnimation({
        name: clipName(ctx, "walk"),
        duration: 1,
        tracks: [
          { bone: bones.leg_l, keyframes: swing(30) },
          { bone: bones.leg_r, keyframes: swing(-30) },
          { bone: bones.shoulder_l, keyframes: swing(-25) },
          { bone: bones.shoulder_r, keyframes: swing(25) },
          { bone: bones.hips, keyframes: [0, 0.25, 0.5, 0.75, 1].map((time, i) => ({ time, position: [0, [0.9, 0.93, 0.9, 0.93, 0.9][i], 0] as Vec3 })) },
        ],
      })).loop = true;
      metaOf(addAnimation({
        name: clipName(ctx, "idle"),
        duration: 2,
        tracks: [
          { bone: bones.spine, keyframes: [{ time: 0, rotation: [0, 0, 0] }, { time: 1, rotation: [3, 0, 0] }, { time: 2, rotation: [0, 0, 0] }] },
          { bone: bones.neck, keyframes: [{ time: 0, rotation: [0, 0, 0] }, { time: 1, rotation: [-2, 6, 0] }, { time: 2, rotation: [0, 0, 0] }] },
        ],
      })).loop = true;
    },
  },
  person: {
    label: "Pessoa",
    build: (ctx) => {
      const look = { ...personDefaults };
      for (const [k, v] of Object.entries(ctx.look ?? {})) if (v !== undefined) Object.assign(look, { [k]: v });
      buildPerson({ base: ctx.base, part: ctx.part, bone: (s) => boneName(ctx, s) }, look);
    },
  },
};

function boneName(ctx: Ctx, suffix: string): string {
  return freeName(`${ctx.base.replace(/[^A-Za-z0-9_-]/g, "_")}_${suffix}`).replace(/[^A-Za-z0-9_-]/g, "_");
}

// "walk" se estiver livre; senão "<modelo>_walk", pra dois personagens não brigarem pelo mesmo nome.
function clipName(ctx: Ctx, base: string): string {
  return animations.has(base) ? `${ctx.base.replace(/[^A-Za-z0-9_-]/g, "_")}_${base}` : base;
}

export const prefabKinds = Object.keys(recipes);
export const prefabLabels = Object.fromEntries(Object.entries(recipes).map(([k, r]) => [k, r.label]));

const baseNames: Record<string, string> = {
  tree: "arvore",
  pine: "pinheiro",
  rock: "pedra",
  bush: "arbusto",
  house: "casa",
  crate: "caixote",
  barrel: "barril",
  chest: "bau",
  torch: "tocha",
  fence: "cerca",
  sword: "espada",
  shield: "escudo",
  mushroom: "cogumelo",
  terrain: "terreno",
  character: "personagem",
  person: "pessoa",
};

export const prefabBase = (kind: string) => baseNames[kind] ?? kind;

export async function addPrefab(opts: { kind: string; name?: string; parent?: string; position?: Vec3; rotation?: Vec3; scale?: Vec3; seed: number; look?: Partial<PersonLook> }): Promise<string> {
  const recipe = recipes[opts.kind];
  if (!recipe) throw new Error(`Modelo desconhecido: ${opts.kind}. Opções: ${prefabKinds.join(", ")}`);
  const base = opts.name ?? freeName(baseNames[opts.kind] ?? opts.kind);
  addGroup({ name: base, parent: opts.parent, position: opts.position, rotation: opts.rotation, scale: opts.scale });
  let s = (opts.seed * 2654435761) >>> 0 || 1;
  const rand = () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 100000) / 100000;
  };
  await recipe.build({ base, rand, part: (suffix) => freeName(`${base}_${suffix}`), look: opts.look });
  return base;
}
