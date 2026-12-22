import * as THREE from "three";

// Desenho 2D da peça aberta: a imagem no fundo, os pedaços por cima, vermelho onde um cai sobre o outro.
export interface UvPicture {
  uv: ArrayLike<number>;
  index: ArrayLike<number> | null;
  // Imagem com a primeira linha em v = 0 (jeito do glTF).
  down: boolean;
  image?: CanvasImageSource & { width: number; height: number };
  dim?: number;
}

export function drawUV(canvas: HTMLCanvasElement | OffscreenCanvas, p: UvPicture) {
  const g = canvas.getContext("2d") as CanvasRenderingContext2D;
  const { width: W, height: H } = canvas;
  const corners = p.index ? p.index.length : p.uv.length / 2;
  const at = (c: number) => (p.index ? p.index[c] : c) * 2;
  let [x0, y0, x1, y1] = [0, 0, 1, 1];
  for (let c = 0; c < corners; c++) {
    const [u, v] = [p.uv[at(c)], p.uv[at(c) + 1]];
    x0 = Math.min(x0, u); x1 = Math.max(x1, u);
    y0 = Math.min(y0, v); y1 = Math.max(y1, v);
  }
  // Encaixe que repete a imagem muitas vezes: mostra até 8 repetições.
  const span = Math.min(8, Math.max(x1 - x0, y1 - y0));
  const pad = 4;
  const k = (Math.min(W, H) - pad * 2) / span;
  const X = (u: number) => pad + (u - x0) * k;
  const Y = (v: number) => (p.down ? pad + (v - y0) * k : H - pad - (v - y0) * k);
  g.fillStyle = "#111113";
  g.fillRect(0, 0, W, H);
  if (p.image) {
    for (let y = Math.floor(y0); y < y0 + span; y++) for (let x = Math.floor(x0); x < x0 + span; x++) g.drawImage(p.image, X(x), p.down ? Y(y) : Y(y + 1), k, k);
    g.fillStyle = `rgba(11,11,12,${p.dim ?? 0.35})`;
    g.fillRect(0, 0, W, H);
  }
  // Conta quantas faces cobrem cada ponto.
  const N = 256;
  const cover = new Uint8Array(N * N);
  let shared = false;
  for (let c = 0; c < corners; c += 3) {
    const q = [0, 1, 2].map((i) => [((X(p.uv[at(c + i)]) / W) * N), ((Y(p.uv[at(c + i) + 1]) / H) * N)]);
    const det = (q[1][0] - q[0][0]) * (q[2][1] - q[0][1]) - (q[2][0] - q[0][0]) * (q[1][1] - q[0][1]);
    if (Math.abs(det) < 1e-9) continue;
    for (let y = Math.max(0, Math.floor(Math.min(q[0][1], q[1][1], q[2][1]))); y <= Math.min(N - 1, Math.max(q[0][1], q[1][1], q[2][1])); y++)
      for (let x = Math.max(0, Math.floor(Math.min(q[0][0], q[1][0], q[2][0]))); x <= Math.min(N - 1, Math.max(q[0][0], q[1][0], q[2][0])); x++) {
        const [a, b] = [x + 0.5 - q[0][0], y + 0.5 - q[0][1]];
        const w1 = (a * (q[2][1] - q[0][1]) - (q[2][0] - q[0][0]) * b) / det;
        const w2 = ((q[1][0] - q[0][0]) * b - a * (q[1][1] - q[0][1])) / det;
        if (w1 > 1e-3 && w2 > 1e-3 && w1 + w2 < 0.999 && ++cover[y * N + x] > 1) shared = true;
      }
  }
  const layer = new OffscreenCanvas(N, N);
  const lg = layer.getContext("2d")!;
  const px = lg.createImageData(N, N);
  for (let i = 0; i < N * N; i++) if (cover[i]) px.data.set(cover[i] > 1 ? [242, 60, 60, 170] : [255, 91, 31, p.image ? 40 : 70], i * 4);
  lg.putImageData(px, 0, 0);
  g.drawImage(layer, 0, 0, W, H);

  // Borda dos pedaços forte; divisão interna fraca, só quando cabe ver.
  const edges = new Map<string, [number, number, number, number, number]>();
  for (let c = 0; c < corners; c += 3)
    for (let i = 0; i < 3; i++) {
      const a = at(c + i), b = at(c + ((i + 1) % 3));
      const [ka, kb] = [`${Math.round(p.uv[a] * 1e5)},${Math.round(p.uv[a + 1] * 1e5)}`, `${Math.round(p.uv[b] * 1e5)},${Math.round(p.uv[b + 1] * 1e5)}`];
      const id = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      const hit = edges.get(id);
      if (hit) hit[4]++;
      else edges.set(id, [p.uv[a], p.uv[a + 1], p.uv[b], p.uv[b + 1], 1]);
    }
  const stroke = (rim: boolean, style: string, w: number) => {
    g.strokeStyle = style;
    g.lineWidth = w;
    g.beginPath();
    for (const [ax, ay, bx, by, n] of edges.values()) if ((n === 1) === rim) (g.moveTo(X(ax), Y(ay)), g.lineTo(X(bx), Y(by)));
    g.stroke();
  };
  if (corners < 60000) stroke(false, "rgba(237,237,238,0.16)", 1);
  stroke(true, "#ff5b1f", Math.max(1, W / 512));
  g.strokeStyle = "#2f2f34";
  g.strokeRect(X(0), p.down ? Y(0) : Y(1), k, k);
  return shared;
}

export const uvPictureOf = (o: THREE.Mesh, image?: UvPicture["image"], real?: THREE.Material): UvPicture => {
  const m = real ?? ((Array.isArray(o.material) ? o.material[0] : o.material) as THREE.MeshStandardMaterial);
  return { uv: o.geometry.getAttribute("uv").array, index: o.geometry.index?.array ?? null, down: Boolean(m.userData?.pictures), image };
};
