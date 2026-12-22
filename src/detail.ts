import { hasMods } from "./modifiers.js";
import * as THREE from "three";
import { dropPictures } from "./images.js";
import { lowVersion } from "./lowpoly.js";
import { triangleCount } from "./meshops.js";
import { addPicture, usedPictures, type PictureSet } from "./pictures.js";
import type { PictureUse } from "./picture-types.js";
import { compile, find, freeName, scene, deleteObject } from "./scene.js";
import { flatGeometry, type Work } from "./unwrap.js";
import { measureUV, type UvRecipe } from "./uv.js";
import type { BakeResult } from "./viewer/detail-bake.js";

// Passa o detalhe de uma peça ou grupo pesado pra uma peça leve, dada ou feita na hora.
export interface DetailOptions {
  from: string;
  to?: string;
  triangles?: number;
  size: number;
  maps: ("normal" | "ao" | "color" | "surface")[];
  distance?: number;
  replace?: boolean;
  name?: string;
}

export interface DetailReport extends BakeResult {
  name: string;
  before: number;
  after: number;
  dropped: number;
  bytes: number;
  aside: boolean;
  notes: string[];
}

export async function passDetail(o: DetailOptions, work: Work): Promise<DetailReport> {
  const from = find(o.from);
  const sources: THREE.Mesh[] = [];
  from.traverse((m) => {
    if (m instanceof THREE.Mesh) sources.push(m);
  });
  if (!sources.length) throw new Error(`"${o.from}" não tem peças com malha`);
  if (o.to && o.triangles) throw new Error("Mande to (peça leve que já existe) ou triangles (o app faz a leve), não os dois");
  if (o.to && o.replace) throw new Error("replace só vale com triangles: a versão feita na hora toma o lugar da pesada");
  if (!o.to && !o.triangles) throw new Error("Diga pra onde passar: to com o nome da peça leve, ou triangles com quantos triângulos a versão leve deve ter");
  if (o.name && scene.getObjectByName(o.name)) throw new Error(`Já existe um objeto chamado "${o.name}"`);
  const target = o.to ? find(o.to) : null;
  if (target && !(target instanceof THREE.Mesh)) throw new Error(`"${o.to}" é um grupo: to precisa ser uma peça só. Junte as peças com combine, ou use triangles pro app fazer a versão leve`);
  if (target && sources.includes(target)) throw new Error("from e to são a mesma peça. Pra ela mesma ficar leve, use triangles com replace true");
  if (target && hasMods(target)) throw new Error(`"${o.to}" tem modificadores. Aplique antes com apply_modifiers: a imagem precisa de uma malha que não mude`);
  const notes: string[] = [];

  // A pesada como aparece pronta: com material inteligente, pintura e imagens.
  const ready = compile();
  const high = new THREE.Group();
  for (const s of sources) {
    const c = ready.getObjectByName(s.name);
    if (!(c instanceof THREE.Mesh) || !c.geometry.getAttribute("position").count) continue;
    const copy = new THREE.Mesh(c.geometry, c.material);
    copy.userData = { smartMaps: c.userData.smartMaps, paintMaps: c.userData.paintMaps, paint: c.userData.paint };
    copy.matrixAutoUpdate = false;
    copy.matrix.copy(c.matrixWorld);
    high.add(copy);
  }
  high.updateMatrixWorld(true);
  const before = (high.children as THREE.Mesh[]).reduce((n, s) => n + triangleCount(s.geometry), 0);

  // A leve feita na hora mora no espaço da pesada, pra herdar posição, giro e escala dela.
  let geometry: THREE.BufferGeometry;
  let matrix: THREE.Matrix4;
  let dropped = 0;
  let recipe: UvRecipe | null = { method: "auto", layout: "pack", margin: Math.min(0.03, 8 / o.size) };
  const shift = new THREE.Vector3();
  const highBox = new THREE.Box3().setFromObject(high);
  if (target) {
    geometry = target.geometry;
    matrix = target.matrixWorld.clone();
    const own = target.userData.uv as UvRecipe | undefined;
    if (own && own.layout === "pack") {
      const m = measureUV(geometry, target.getWorldScale(new THREE.Vector3()));
      if (m && !m.tiled && m.shared < 0.01) recipe = null;
      else notes.push("O encaixe da peça leve tinha faces sobrepostas: ela foi aberta de novo");
    }
    const lowBox = new THREE.Box3().setFromObject(target);
    const gap = lowBox.getCenter(new THREE.Vector3()).sub(highBox.getCenter(new THREE.Vector3()));
    // Lado a lado: compara como se uma estivesse em cima da outra.
    if (gap.length() > highBox.getSize(new THREE.Vector3()).length() * 0.25) {
      shift.copy(gap);
      notes.push("As duas estão separadas: o app comparou como se estivessem no mesmo lugar, pelo centro");
    }
  } else {
    matrix = from.matrixWorld.clone();
    if (Math.abs(matrix.determinant()) < 1e-12) throw new Error(`"${o.from}" tem escala zero`);
    const inverse = matrix.clone().invert();
    const count = high.children.reduce((n, m) => n + triangleCount((m as THREE.Mesh).geometry), 0);
    const soup = new Float32Array(count * 9);
    let at = 0;
    const v = new THREE.Vector3();
    for (const m of high.children as THREE.Mesh[]) {
      const toLocal = inverse.clone().multiply(m.matrixWorld);
      const back = toLocal.determinant() < 0;
      const [pos, index] = [m.geometry.getAttribute("position"), m.geometry.index];
      for (let i = 0; i < triangleCount(m.geometry) * 3; i++, at += 3) {
        const k = back && i % 3 ? i - (i % 3) + 3 - (i % 3) : i;
        v.fromBufferAttribute(pos, index ? index.getX(k) : k).applyMatrix4(toLocal).toArray(soup, at);
      }
    }
    if (o.triangles! >= count) throw new Error(`"${o.from}" já tem só ${count.toLocaleString("pt-BR")} triângulos. Peça menos que isso`);
    ({ geometry, dropped } = await lowVersion(soup, o.triangles!));
  }

  const job = {
    high: { ...high.toJSON(), pictures: usedPictures(high) },
    low: { ...flatGeometry(geometry), uv: recipe ? undefined : new Float32Array(geometry.getAttribute("uv").array) },
    matrix: matrix.toArray(),
    shift: shift.toArray(),
    recipe,
    size: o.size,
    maps: { normal: o.maps.includes("normal"), ao: o.maps.includes("ao"), color: o.maps.includes("color"), surface: o.maps.includes("surface") },
    distance: o.distance ?? null,
  };
  const r = await work<BakeResult>("bake", job);
  if (find(o.from) !== from || (target && (target.geometry !== geometry || !target.parent))) throw new Error("As peças mudaram enquanto o detalhe era passado. Tente de novo");

  const done = new THREE.BufferGeometry();
  done.setAttribute("position", new THREE.BufferAttribute(new Float32Array(r.position), 3));
  done.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(r.normal), 3));
  done.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(r.uv), 2));
  done.setIndex(new THREE.BufferAttribute(new Uint32Array(r.index), 1));
  done.computeBoundingBox();
  done.computeBoundingSphere();
  let bytes = 0;
  const use = (data?: ArrayBuffer): PictureUse | undefined => {
    if (!data) return undefined;
    bytes += data.byteLength;
    return { id: addPicture(new Uint8Array(data)), wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping, repeat: [1, 1], offset: [0, 0], rotation: 0 };
  };
  const orm = use(r.images.orm);
  const set: PictureSet = { baked: o.from };
  const slots = { map: use(r.images.color), normal: use(r.images.normal), emissive: use(r.images.emissive), orm: orm && job.maps.surface ? orm : undefined, ao: orm && job.maps.ao ? orm : undefined };
  for (const [k, u] of Object.entries(slots)) if (u) Object.assign(set, { [k]: u });

  let mesh: THREE.Mesh;
  if (target) {
    mesh = target;
    dropPictures(mesh);
    mesh.geometry = done;
    if (mesh.userData.spec) mesh.userData.base = mesh.userData.spec.type;
    for (const k of ["spec", "polys", "uv", "paint"]) delete mesh.userData[k];
    mesh.userData.shape = "mesh";
  } else {
    mesh = new THREE.Mesh(done, new THREE.MeshStandardMaterial());
    mesh.name = o.name ?? (o.replace ? o.from : freeName(`${o.from}_leve`));
    Object.assign(mesh.userData, { shape: "mesh", base: "versão leve", flat: false });
    mesh.position.copy(from.position);
    mesh.quaternion.copy(from.quaternion);
    mesh.scale.copy(from.scale);
    // Um osso só segurando tudo: a leve segue o mesmo.
    const bones = new Set(sources.map((s) => (s.userData.skin ? "pele" : (s.userData.bone as string | undefined))));
    const bone = bones.size === 1 ? [...bones][0] : undefined;
    if (bone && bone !== "pele") mesh.userData.bone = bone;
    else if ([...bones].some(Boolean)) notes.push("A pesada segue mais de um osso e a leve ficou solta: prenda com bind_to_bone ou bind_skin");
    const parent = from.parent!;
    if (o.replace) deleteObject(o.from);
    parent.add(mesh);
    if (!o.replace) {
      const wide = highBox.getSize(new THREE.Vector3()).x;
      mesh.updateWorldMatrix(true, false);
      const spot = mesh.getWorldPosition(new THREE.Vector3());
      spot.x += wide * 1.15;
      mesh.position.copy(parent.worldToLocal(spot));
    }
  }
  const old = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial;
  const mat = new THREE.MeshStandardMaterial({ side: old.side });
  const { texture: _t, smart: _s, pictures: _p, ...rest } = old.userData;
  if (o.maps.includes("color")) {
    mat.color.set(r.look.color);
    mat.emissive.set(r.look.emissive);
    mat.emissiveIntensity = r.look.glow;
  } else mat.color.copy(old.color);
  mat.roughness = o.maps.includes("surface") ? r.look.roughness : old.roughness;
  mat.metalness = o.maps.includes("surface") ? r.look.metalness : old.metalness;
  mat.userData = { ...rest, pictures: set };
  // Tirando as imagens, a peça fica com a média da pesada.
  set.was = {
    ...(slots.map ? { color: r.mean.color } : {}),
    ...(slots.orm ? { roughness: r.mean.roughness, metalness: r.mean.metalness } : {}),
    ...(slots.emissive ? { emissive: r.mean.emissive } : {}),
  };
  mesh.material = mat;
  return { ...r, name: mesh.name, before, after: triangleCount(done), dropped, bytes, aside: !target && !o.replace, notes };
}

