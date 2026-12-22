import * as THREE from "three";

// Versão leve: as peças com desgaste pintado (material inteligente) de cada objeto viram uma malha só,
// com uma imagem dividida entre todas. Cada ilha da peça é copiada pra imagem nova no tamanho que a área dela pede.

// Lados possíveis da imagem, em pixels.
const SIZES = [256, 512, 1024, 2048];
// Metros por pixel que a imagem procura ter, e o pior aceitável antes de abrir outra imagem.
const TEXEL = 0.006;
// Objeto pequeno é visto de perto: a imagem de 256 só serve pra miudeza.
const TINY = 0.001;
const WORST = 0.009;
// Quanto da imagem as ilhas costumam ocupar.
const FILL = 0.7;
const GAP = 6;

interface Source {
  n: number;
  color: Uint8Array;
  orm: Uint8Array;
  normal: Uint8Array;
}

interface Piece {
  mesh: THREE.Mesh;
  src: Source;
  tris: number[];
  area: number;
  // Peça espelhada: a ordem dos cantos precisa virar junto.
  mirrored: boolean;
}

interface Island {
  piece: Piece;
  tris: number[];
  // Canto e tamanho na imagem de origem, em pixels.
  x: number;
  y: number;
  w: number;
  h: number;
  // Pixels da origem por metro.
  density: number;
  k: number;
  dx: number;
  dy: number;
}

const toLinear = new Float32Array(256).map((_, i) => {
  const v = i / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
});
const toSrgb = (v: number) => Math.round((v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055) * 255);

const pixels = (t: THREE.Texture | null) => (t?.image as { data?: Uint8Array; width: number } | undefined)?.data;

export function packSmart(root: THREE.Object3D) {
  root.updateMatrixWorld(true);
  const animated = new Set(root.animations.flatMap((c) => c.tracks.map((t) => t.name.split(".")[0])));
  // Personagem solto na cena, sem grupo: as peças dele se juntam pelo esqueleto.
  const loose = new Map<THREE.Skeleton, THREE.Object3D[]>();
  for (const top of [...root.children]) {
    if (top instanceof THREE.SkinnedMesh) loose.set(top.skeleton, [...(loose.get(top.skeleton) ?? []), top]);
    else packObject(top, [top], top.name, animated);
  }
  // Textura comum repetida: a imagem é a mesma em todas as peças, e em JPEG pesa bem menos.
  const light = new Map<THREE.Texture, THREE.Texture>();
  // A textura de modelo importado é a mesma da próxima foto: a troca de formato vai numa cópia.
  const asJpeg = (t: THREE.Texture | null) => {
    if (!t) return t;
    let c = light.get(t);
    if (!c) light.set(t, (c = t.clone()));
    c.userData.mimeType = "image/jpeg";
    return c;
  };
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    for (const m of (Array.isArray(o.material) ? o.material : [o.material]) as THREE.MeshStandardMaterial[])
      if (m.userData?.texture) for (const t of [m.map, m.normalMap, m.roughnessMap]) if (t) t.userData.mimeType = "image/jpeg";
      else if (m.userData?.pictures) {
        if (!m.transparent && !m.alphaTest) m.map = asJpeg(m.map);
        m.normalMap = asJpeg(m.normalMap);
        m.emissiveMap = asJpeg(m.emissiveMap);
      }
  });
  for (const [skeleton, list] of loose) packObject(root, list, skeleton.bones[0].name, animated);
}

function packObject(top: THREE.Object3D, members: THREE.Object3D[], name: string, animated: Set<string>) {
  const pieces: Piece[] = [];
  for (const member of members) member.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || Array.isArray(o.material)) return;
    const m = o.material as THREE.MeshStandardMaterial;
    const [color, orm, normal] = [pixels(m.map), pixels(m.roughnessMap), pixels(m.normalMap)];
    if (!(m.userData?.smart || m.userData?.painted) || !color || !orm || !normal) return;
    const src = { n: (m.map!.image as { width: number }).width, color, orm, normal };
    pieces.push({ mesh: o, src, ...visible(o), mirrored: o.matrixWorld.determinant() < 0 });
  });
  if (!pieces.length) return;

  // Objeto grande demais pra uma imagem só ganha mais de uma, em vez de ficar borrado.
  const room = (SIZES[SIZES.length - 1] * WORST) ** 2 * FILL;
  let batch: Piece[] = [];
  let sum = 0;
  const batches = [batch];
  for (const p of pieces) {
    if (batch.length && sum + p.area > room) {
      batches.push((batch = []));
      sum = 0;
    }
    batch.push(p);
    sum += p.area;
  }
  for (const [i, b] of batches.entries()) join(top, name, b, animated, batches.length > 1 ? `_${i + 1}` : "");

  const clean = (o: THREE.Object3D) => {
    for (const c of [...o.children]) clean(c);
    if (o !== top && o.type === "Group" && !o.children.length && !animated.has(o.name)) o.removeFromParent();
  };
  if (members[0] === top) clean(top);
}

// Triângulos que contam: os que têm área e não estão escondidos (a lista vem pronta do app).
function visible(mesh: THREE.Mesh): { tris: number[]; area: number } {
  const geo = mesh.geometry as THREE.BufferGeometry;
  const pos = geo.getAttribute("position");
  const index = geo.index!;
  const shown = mesh.userData.shownFaces as number[] | undefined;
  delete mesh.userData.shownFaces;
  const count = index.count / 3;
  const list = shown ?? Array.from({ length: count }, (_, i) => i);
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const tris: number[] = [];
  let area = 0;
  for (const t of list) {
    a.fromBufferAttribute(pos, index.getX(t * 3)).applyMatrix4(mesh.matrixWorld);
    b.fromBufferAttribute(pos, index.getX(t * 3 + 1)).applyMatrix4(mesh.matrixWorld).sub(a);
    c.fromBufferAttribute(pos, index.getX(t * 3 + 2)).applyMatrix4(mesh.matrixWorld).sub(a);
    const s = b.cross(c).length() / 2;
    if (s < 1e-12) continue;
    area += s;
    tris.push(t);
  }
  return { tris, area };
}

// Separa as ilhas da peça: triângulos que dividem um ponto da imagem são da mesma.
function islandsOf(piece: Piece): Island[] {
  const geo = piece.mesh.geometry as THREE.BufferGeometry;
  const uv = geo.getAttribute("uv");
  const pos = geo.getAttribute("position");
  const index = geo.index!;
  const N = piece.src.n;
  const ids = new Map<number, number>();
  const parent: number[] = [];
  const root = (i: number) => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const at = (v: number) => {
    const k = Math.round(uv.getX(v) * 262144) * 1048576 + Math.round(uv.getY(v) * 262144);
    let id = ids.get(k);
    if (id === undefined) {
      ids.set(k, (id = parent.length));
      parent.push(id);
    }
    return id;
  };
  const firsts = piece.tris.map((t) => {
    const [i, j, k] = [0, 1, 2].map((c) => at(index.getX(t * 3 + c)));
    parent[root(j)] = root(i);
    parent[root(k)] = root(i);
    return i;
  });
  const groups = new Map<number, number[]>();
  piece.tris.forEach((t, i) => {
    const r = root(firsts[i]);
    const g = groups.get(r);
    if (g) g.push(t);
    else groups.set(r, [t]);
  });
  const p = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  return [...groups.values()].map((tris) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, flat = 0, world = 0;
    for (const t of tris) {
      const v = [0, 1, 2].map((c) => index.getX(t * 3 + c));
      const q = v.map((i) => [uv.getX(i) * N, uv.getY(i) * N]);
      for (const [x, y] of q) {
        x0 = Math.min(x0, x); x1 = Math.max(x1, x);
        y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      }
      flat += Math.abs((q[1][0] - q[0][0]) * (q[2][1] - q[0][1]) - (q[2][0] - q[0][0]) * (q[1][1] - q[0][1])) / 2;
      v.forEach((i, c) => p[c].fromBufferAttribute(pos, i).applyMatrix4(piece.mesh.matrixWorld));
      world += p[1].sub(p[0]).cross(p[2].sub(p[0])).length() / 2;
    }
    return { piece, tris, x: x0, y: y0, w: x1 - x0, h: y1 - y0, density: Math.sqrt(flat / world) || 1, k: 1, dx: 0, dy: 0 };
  });
}

// Prateleiras, as ilhas mais altas primeiro. Peça miúda tem mais pixels por metro na origem e continua com mais aqui,
// senão a fechadura borraria pra tábua ficar nítida. Ninguém cresce além da imagem de origem.
function tryPack(sorted: Island[], size: number, density: number): boolean {
  let x = 0, y = 0, shelf = 0;
  const order = sorted.map((is) => {
    is.k = Math.min(1, density * Math.sqrt(1 / is.density));
    return { is, w: is.w * is.k + GAP, h: is.h * is.k + GAP };
  }).sort((a, b) => b.h - a.h);
  const shelves: { x: number; y: number; h: number }[] = [];
  for (const { is, w, h } of order) {
    if (w > size) return false;
    const s = shelves.find((k) => k.x + w <= size && h <= k.h);
    if (s) {
      x = s.x;
      y = s.y;
      s.x += w;
    } else {
      if (shelf + h > size) return false;
      x = 0;
      y = shelf;
      shelves.push({ x: w, y, h });
      shelf += h;
    }
    is.dx = x + GAP / 2;
    is.dy = y + GAP / 2;
  }
  return true;
}

function pack(islands: Island[], area: number): number {
  const want = SIZES.find((s) => Math.sqrt(area / FILL) / s <= (s === SIZES[0] ? TINY : TEXEL)) ?? SIZES[SIZES.length - 1];
  for (let i = SIZES.indexOf(want); i < SIZES.length; i++) {
    const size = SIZES[i];
    let lo = 0, hi = Math.max(...islands.map((is) => Math.sqrt(is.density)));
    if (tryPack(islands, size, hi)) return size;
    for (let n = 0; n < 24; n++) {
      const mid = (lo + hi) / 2;
      if (tryPack(islands, size, mid)) lo = mid;
      else hi = mid;
    }
    // Pedacinhos demais: a margem entre eles comeria a imagem inteira, então pega a próxima.
    if (lo > 0 && (texel(islands, area) <= TEXEL * 2.2 || i === SIZES.length - 1) && tryPack(islands, size, lo)) return size;
  }
  return 0;
}

// Metros por pixel que saíram, na média da área.
function texel(islands: Island[], area: number): number {
  return Math.sqrt(area / islands.reduce((s, is) => s + is.w * is.h * is.k * is.k * FILL, 0));
}

function join(top: THREE.Object3D, name: string, pieces: Piece[], animated: Set<string>, suffix: string) {
  const islands = pieces.flatMap(islandsOf);
  const area = pieces.reduce((s, p) => s + p.area, 0);
  const size = islands.length ? pack(islands, area) : 0;
  if (islands.length && !size) return;
  const maps = islands.length ? paint(islands, size) : null;

  // Uma malha por quem se mexe junto (o objeto parado, cada esqueleto) e por brilho ou transparência diferente.
  const groups = new Map<string, { at: THREE.Object3D; islands: Island[] }>();
  for (const is of islands) {
    const { mesh } = is.piece;
    let at: THREE.Object3D = mesh.parent ?? top;
    if (!(mesh instanceof THREE.SkinnedMesh)) {
      at = mesh;
      while (at !== top && !(at instanceof THREE.Bone) && !animated.has(at.name)) at = at.parent!;
    }
    const m = mesh.material as THREE.MeshStandardMaterial;
    const key = [mesh instanceof THREE.SkinnedMesh ? mesh.skeleton.uuid : "", at.uuid, m.emissive.getHexString(), m.emissiveIntensity, m.opacity, m.side].join("|");
    const g = groups.get(key);
    if (g) g.islands.push(is);
    else groups.set(key, { at, islands: [is] });
  }

  const joined: { mesh: THREE.Mesh; at: THREE.Object3D }[] = [];
  for (const { at, islands: list } of groups.values()) {
    const first = list[0].piece.mesh;
    const m = (first.material as THREE.MeshStandardMaterial).clone();
    m.name = `${name}_pintura${suffix}`;
    m.userData = { smart: { pieces: new Set(list.map((is) => is.piece)).size } };
    m.map = maps!.color;
    m.roughnessMap = m.metalnessMap = maps!.orm;
    m.normalMap = maps!.normal;
    const skeleton = first instanceof THREE.SkinnedMesh ? first.skeleton : null;
    const geo = geometry(list, size, skeleton ? null : at);
    const mesh = skeleton ? new THREE.SkinnedMesh(geo, m) : new THREE.Mesh(geo, m);
    mesh.name = pieces.length === 1 ? first.name : `${name}_pintado${suffix}${joined.length ? `_${joined.length + 1}` : ""}`;
    joined.push({ mesh, at });
  }

  // No lugar da peça que segura outras fica um grupo vazio.
  const swapped = new Map<THREE.Object3D, THREE.Object3D>();
  for (const { mesh } of pieces) {
    if (mesh === top || mesh.children.length || animated.has(mesh.name)) {
      const holder = new THREE.Group();
      holder.name = pieces.length === 1 ? `${mesh.name}_grupo` : mesh.name;
      holder.position.copy(mesh.position);
      holder.quaternion.copy(mesh.quaternion);
      holder.scale.copy(mesh.scale);
      mesh.parent!.add(holder);
      for (const c of [...mesh.children]) holder.add(c);
      swapped.set(mesh, holder);
    }
    mesh.removeFromParent();
  }
  for (const { mesh, at } of joined) {
    const parent = swapped.get(at) ?? at;
    parent.add(mesh);
    if (mesh instanceof THREE.SkinnedMesh) {
      const first = [...groups.values()].find((g) => g.at === at && g.islands[0].piece.mesh instanceof THREE.SkinnedMesh)!.islands[0].piece.mesh as THREE.SkinnedMesh;
      mesh.updateMatrixWorld(true);
      mesh.bind(first.skeleton, first.bindMatrix);
    }
  }
}

// Junta as ilhas numa malha só, com os pontos no espaço de quem vai segurar a malha (peça com osso já está nele).
function geometry(list: Island[], size: number, at: THREE.Object3D | null): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], joint: number[] = [], weight: number[] = [], index: number[] = [];
  const v = new THREE.Vector3();
  const inverse = at ? at.matrixWorld.clone().invert() : null;
  for (const is of list) {
    const { mesh, src, mirrored } = is.piece;
    const geo = mesh.geometry as THREE.BufferGeometry;
    const [p, n, t] = ["position", "normal", "uv"].map((k) => geo.getAttribute(k));
    const matrix = inverse ? new THREE.Matrix4().multiplyMatrices(inverse, mesh.matrixWorld) : new THREE.Matrix4().identity();
    const turn = new THREE.Matrix3().getNormalMatrix(matrix);
    const ids = new Map<string, number>();
    const put = (i: number) => {
      const w = [p.getX(i), p.getY(i), p.getZ(i), n.getX(i), n.getY(i), n.getZ(i), t.getX(i), t.getY(i)];
      const key = w.map((x) => Math.round(x * 1e5)).join();
      let id = ids.get(key);
      if (id !== undefined) return id;
      ids.set(key, (id = pos.length / 3));
      pos.push(...v.set(w[0], w[1], w[2]).applyMatrix4(matrix));
      nor.push(...v.set(w[3], w[4], w[5]).applyMatrix3(turn).normalize());
      uv.push((is.dx + (w[6] * src.n - is.x) * is.k) / size, (is.dy + (w[7] * src.n - is.y) * is.k) / size);
      if (!at) {
        const [j, s] = [geo.getAttribute("skinIndex"), geo.getAttribute("skinWeight")];
        joint.push(j.getX(i), j.getY(i), j.getZ(i), j.getW(i));
        weight.push(s.getX(i), s.getY(i), s.getZ(i), s.getW(i));
      }
      return id;
    };
    for (const f of is.tris) {
      const [a, b, c] = [0, 1, 2].map((k) => put(geo.index!.getX(f * 3 + k)));
      if (at && mirrored !== at.matrixWorld.determinant() < 0) index.push(a, c, b);
      else index.push(a, b, c);
    }
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  if (!at) {
    out.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(joint, 4));
    out.setAttribute("skinWeight", new THREE.Float32BufferAttribute(weight, 4));
  }
  return out.setIndex(index);
}

function paint(islands: Island[], N: number) {
  const color = new Uint8Array(N * N * 4), orm = new Uint8Array(N * N * 4), normal = new Uint8Array(N * N * 4);
  const done = new Uint8Array(N * N);
  let metalMin = 255, metalMax = 0;
  for (const is of islands) {
    const { src, mesh } = is.piece;
    const S = src.n;
    const geo = mesh.geometry as THREE.BufferGeometry;
    const uv = geo.getAttribute("uv");
    // Pontos lidos da origem por pixel: encolher sem ler todos deixaria a imagem cheia de chuvisco.
    const n = Math.min(8, Math.max(1, Math.round(1 / is.k)));
    const sample = (px: number, py: number) => {
      let r = 0, g = 0, b = 0, o = 0, q = 0, m = 0, x = 0, y = 0, z = 0;
      for (let j = 0; j < n; j++)
        for (let i = 0; i < n; i++) {
          const fx = is.x + (px + (i + 0.5) / n - is.dx) / is.k - 0.5, fy = is.y + (py + (j + 0.5) / n - is.dy) / is.k - 0.5;
          const x0 = Math.floor(fx), y0 = Math.floor(fy);
          for (let c = 0; c < 4; c++) {
            const w = (c & 1 ? fx - x0 : 1 - fx + x0) * (c & 2 ? fy - y0 : 1 - fy + y0);
            if (w === 0) continue;
            const a = (Math.min(S - 1, Math.max(0, y0 + (c >> 1))) * S + Math.min(S - 1, Math.max(0, x0 + (c & 1)))) * 4;
            r += toLinear[src.color[a]] * w; g += toLinear[src.color[a + 1]] * w; b += toLinear[src.color[a + 2]] * w;
            o += src.orm[a] * w; q += src.orm[a + 1] * w; m += src.orm[a + 2] * w;
            x += (src.normal[a] - 127.5) * w; y += (src.normal[a + 1] - 127.5) * w; z += (src.normal[a + 2] - 127.5) * w;
          }
        }
      const at = (py * N + px) * 4, k = n * n, l = 127.5 / (Math.hypot(x, y, z) || 1);
      color[at] = toSrgb(r / k); color[at + 1] = toSrgb(g / k); color[at + 2] = toSrgb(b / k);
      orm[at] = Math.round(o / k); orm[at + 1] = Math.round(q / k);
      const metal = (orm[at + 2] = Math.round(m / k));
      metalMin = Math.min(metalMin, metal);
      metalMax = Math.max(metalMax, metal);
      normal[at] = Math.round(x * l + 127.5); normal[at + 1] = Math.round(y * l + 127.5); normal[at + 2] = Math.round(z * l + 127.5);
    };
    for (const t of is.tris) {
      const p = [0, 1, 2].map((c) => {
        const v = geo.index!.getX(t * 3 + c);
        return [is.dx + (uv.getX(v) * S - is.x) * is.k - 0.5, is.dy + (uv.getY(v) * S - is.y) * is.k - 0.5];
      });
      const det = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[2][0] - p[0][0]) * (p[1][1] - p[0][1]);
      if (Math.abs(det) < 1e-9) continue;
      const side = det > 0 ? 1 : -1;
      const edge = [0, 1, 2].map((e) => {
        const [a, b] = [p[e], p[(e + 1) % 3]];
        const l = side / (Math.hypot(b[0] - a[0], b[1] - a[1]) || 1);
        return [-(b[1] - a[1]) * l, (b[0] - a[0]) * l, ((b[1] - a[1]) * a[0] - (b[0] - a[0]) * a[1]) * l];
      });
      // Passa quase um pixel da borda, que o filtro da engine também lê.
      const M = 0.9;
      const xs = p.map((q) => q[0]), ys = p.map((q) => q[1]);
      for (let y = Math.max(0, Math.ceil(Math.min(...ys) - M)); y <= Math.min(N - 1, Math.floor(Math.max(...ys) + M)); y++)
        for (let x = Math.max(0, Math.ceil(Math.min(...xs) - M)); x <= Math.min(N - 1, Math.floor(Math.max(...xs) + M)); x++) {
          if (done[y * N + x] || edge.some(([a, b, c]) => a * x + b * y + c < -M)) continue;
          done[y * N + x] = 1;
          sample(x, y);
        }
    }
  }
  // Menos tons de aspereza e metal: ninguém vê a diferença e o PNG cai pela metade.
  for (let i = 0; i < orm.length; i += 4) {
    orm[i + 1] = Math.min(255, Math.round(orm[i + 1] / 8) * 8);
    orm[i + 2] = Math.min(255, Math.round(orm[i + 2] / 16) * 16);
  }
  bleed([color, orm, normal], done, N);
  const texture = (data: Uint8Array<ArrayBuffer>, mimeType: string) => {
    const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.userData.mimeType = mimeType;
    return t;
  };
  const out = {
    color: texture(color, "image/jpeg"),
    // JPEG borra a troca de metal pra tinta e deixa um contorno claro: só serve se o metal for quase igual em tudo.
    orm: texture(orm, metalMax - metalMin < 13 ? "image/jpeg" : "image/png"),
    normal: texture(normal, "image/jpeg"),
  };
  out.color.colorSpace = THREE.SRGBColorSpace;
  return out;
}

// Estica as bordas das ilhas até encher o vazio: de longe a engine usa a imagem reduzida e puxaria o que está do lado.
function bleed(images: Uint8Array[], done: Uint8Array, N: number) {
  const from = new Int32Array(N * N).fill(-1);
  const queue: number[] = [];
  for (let i = 0; i < N * N; i++) if (done[i]) {
    from[i] = i;
    queue.push(i);
  }
  for (let q = 0; q < queue.length; q++) {
    const i = queue[q], x = i % N;
    for (const j of [x > 0 ? i - 1 : -1, x < N - 1 ? i + 1 : -1, i - N, i + N]) {
      if (j < 0 || j >= N * N || from[j] >= 0) continue;
      from[j] = from[i];
      queue.push(j);
    }
  }
  for (let i = 0; i < N * N; i++) {
    if (done[i] || from[i] < 0) continue;
    for (const img of images) for (let c = 0; c < 4; c++) img[i * 4 + c] = img[from[i] * 4 + c];
  }
  for (const img of images) for (let i = 3; i < img.length; i += 4) img[i] = 255;
}
