// Cena pronta da Godot (.tscn) ao lado do .glb: liga cada nível de longe na distância certa.
// O .glb sozinho também abre: nele os níveis de longe vêm escondidos.

interface Node {
  name?: string;
  children?: number[];
  skin?: number;
  extras?: { lodPiece?: { next: string; end: number }; lodLevel?: { begin: number; next?: string; hide?: number } };
}

export function glbJson(glb: ArrayBuffer): any {
  const length = new DataView(glb).getUint32(12, true);
  return JSON.parse(new TextDecoder().decode(new Uint8Array(glb, 20, length)));
}

// Os nomes que a Godot dá ao importar: troca os sinais proibidos e numera os repetidos, na ordem do arquivo.
function godotNames(nodes: Node[]): string[] {
  const used = new Set<string>();
  return nodes.map((n) => {
    const base = (n.name ?? "Node").replace(/[.:@/"%]/g, "_");
    let name = base;
    for (let i = 2; used.has(name); i++) name = `${base}${i}`;
    used.add(name);
    return name;
  });
}

export function godotScene(glb: ArrayBuffer, file: string): string | null {
  const json = glbJson(glb);
  const nodes = (json.nodes ?? []) as Node[];
  if (!nodes.some((n) => n.extras?.lodLevel)) return null;
  const names = godotNames(nodes);
  const parent = new Map<number, number>();
  nodes.forEach((n, i) => n.children?.forEach((c) => parent.set(c, i)));
  // Ao importar, a Godot troca os ossos por um Skeleton3D no lugar do primeiro osso e põe dentro dele as malhas que dobram.
  const skeletons = new Map<number, number>();
  const count = new Map<number, number>();
  const homeOf = (skin: number) => {
    const joints = new Set<number>(json.skins[skin].joints);
    const root = [...joints].find((j) => !joints.has(parent.get(j) ?? -1))!;
    const at = parent.get(root);
    if (!skeletons.has(root)) {
      const n = (count.get(at ?? -1) ?? 0) + 1;
      count.set(at ?? -1, n);
      skeletons.set(root, names.push(n > 1 ? `Skeleton3D${n}` : "Skeleton3D") - 1);
      if (at !== undefined) parent.set(skeletons.get(root)!, at);
    }
    return skeletons.get(root)!;
  };
  nodes.forEach((n, i) => n.skin !== undefined && parent.set(i, homeOf(n.skin)));
  const chain = (i: number): number[] => (parent.has(i) ? [...chain(parent.get(i)!), i] : [i]);
  const byName = new Map(nodes.map((n, i) => [n.name, i]));
  // Caminho de um nó até outro, como a Godot escreve.
  const between = (from: number, to: number) => {
    const [a, b] = [chain(from), chain(to)];
    let k = 0;
    while (k < a.length && k < b.length - 1 && a[k] === b[k]) k++;
    return [...a.slice(k).map(() => ".."), ...b.slice(k).map((i) => names[i])].join("/");
  };
  const quote = (s: string) => JSON.stringify(s);
  const title = file.replace(/\.glb$/i, "");
  const out = [`[gd_scene load_steps=2 format=3]`, `[ext_resource type="PackedScene" path=${quote(file)} id="1"]`, `[node name=${quote(title.replace(/[.:@/"%]/g, "_"))} instance=ExtResource("1")]`];
  nodes.forEach((n, i) => {
    const { lodPiece, lodLevel } = n.extras ?? {};
    if (!lodPiece && !lodLevel) return;
    const lines = [`[node name=${quote(names[i])} parent=${quote(chain(i).slice(0, -1).map((k) => names[k]).join("/") || ".")}]`];
    if (lodLevel) {
      lines.push("visible = true", `visibility_range_begin = ${lodLevel.begin.toFixed(3)}`, `visibility_range_begin_margin = ${(lodLevel.begin * 0.05).toFixed(3)}`);
      if (lodLevel.hide) lines.push(`visibility_range_end = ${lodLevel.hide.toFixed(3)}`);
    }
    const next = byName.get(lodPiece?.next ?? lodLevel?.next ?? "");
    if (next !== undefined) {
      // Um nó não pode seguir quem está dentro dele: a peça única some pela própria distância.
      if (lodPiece && chain(next).includes(i)) lines.push(`visibility_range_end = ${lodPiece.end.toFixed(3)}`, `visibility_range_end_margin = ${(lodPiece.end * 0.05).toFixed(3)}`);
      else lines.push(`visibility_parent = NodePath(${quote(between(i, next))})`);
    }
    out.push(lines.join("\n"));
  });
  return `${out.join("\n\n")}\n`;
}
