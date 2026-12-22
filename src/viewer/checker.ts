import * as THREE from "three";

// Xadrez de conferência: quadrado que sai torto ou de outro tamanho mostra imagem esticada.
let board: HTMLCanvasElement | null = null;
export function checkerCanvas(): HTMLCanvasElement {
  if (board) return board;
  const n = 1024, cells = 8, c = n / cells;
  board = document.createElement("canvas");
  board.width = board.height = n;
  const g = board.getContext("2d")!;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.font = `600 ${c * 0.42}px -apple-system, sans-serif`;
  for (let y = 0; y < cells; y++)
    for (let x = 0; x < cells; x++) {
      const dark = (x + y) % 2 === 0;
      g.fillStyle = dark ? "#4a4d52" : "#c9ccd1";
      g.fillRect(x * c, y * c, c, c);
      g.fillStyle = dark ? "#c9ccd1" : "#4a4d52";
      g.fillText(`${"ABCDEFGH"[x]}${y + 1}`, (x + 0.5) * c, (y + 0.52) * c);
    }
  return board;
}

// Troca a aparência das peças pelo xadrez. Devolve como voltar atrás.
export function showChecker(root: THREE.Object3D): () => void {
  const undo: (() => void)[] = [];
  const made: { dispose(): void }[] = [];
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || !o.geometry.getAttribute("uv") || o.userData.decal) return;
    const was = o.material;
    const first = (Array.isArray(was) ? was[0] : was) as THREE.MeshStandardMaterial;
    const t = new THREE.CanvasTexture(checkerCanvas());
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    // Imagem usa o v de cima pra baixo.
    t.flipY = !first.userData?.pictures;
    const mat = new THREE.MeshStandardMaterial({ map: t, roughness: 0.8, side: first.side });
    o.material = Array.isArray(was) ? was.map(() => mat) : mat;
    made.push(t, mat);
    undo.push(() => (o.material = was));
  });
  return () => {
    undo.forEach((f) => f());
    made.forEach((m) => m.dispose());
  };
}
