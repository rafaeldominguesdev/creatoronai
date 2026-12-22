import * as THREE from "three";

// Exportar só uma parte da cena. Trabalha na cópia que vai pro arquivo, antes de tudo ser montado.
export interface Only {
  names: string[];
  // Leva o que saiu pra posição zero, pra peça chegar no jogo com o próprio eixo na origem.
  origin?: boolean;
}

function rootOf(bone: THREE.Object3D): THREE.Object3D {
  let root = bone;
  while (root.parent instanceof THREE.Bone) root = root.parent;
  return root;
}

export function keepOnly(out: THREE.Scene, { names, origin }: Only) {
  out.updateMatrixWorld(true);
  const picked = names.map((n) => out.getObjectByName(n)).filter((o) => o !== undefined);
  const keep = new Set<THREE.Object3D>();
  // Quem só segura o que fica: continua pra manter o lugar, mas não aparece.
  const path = new Set<THREE.Object3D>();
  const hold = (o: THREE.Object3D) => o.traverseAncestors((p) => void path.add(p));
  for (const o of picked) {
    o.traverse((c) => void keep.add(c));
    hold(o);
  }
  // Peça presa em osso leva o esqueleto inteiro.
  for (const o of [...keep]) {
    const bone = out.getObjectByName(o.userData.bone ?? o.userData.skin?.root ?? "");
    if (!(bone instanceof THREE.Bone)) continue;
    const root = rootOf(bone);
    root.traverse((b) => {
      if (!(b instanceof THREE.Bone)) return;
      path.add(b);
      hold(b);
    });
  }
  const at = new THREE.Vector3();
  if (origin && picked.length === 1) picked[0].getWorldPosition(at);
  else if (origin) {
    const box = new THREE.Box3();
    for (const o of picked) box.expandByObject(o);
    if (!box.isEmpty()) box.getCenter(at).setY(box.min.y);
  }

  const prune = (o: THREE.Object3D) => {
    for (const c of [...o.children]) {
      if (keep.has(c)) continue;
      if (!path.has(c)) {
        c.removeFromParent();
        continue;
      }
      prune(c);
      if (!(c instanceof THREE.Mesh) && !c.userData.light) continue;
      const group = new THREE.Group();
      group.name = c.name;
      group.position.copy(c.position);
      group.quaternion.copy(c.quaternion);
      group.scale.copy(c.scale);
      group.add(...c.children);
      o.add(group);
      c.removeFromParent();
    }
  };
  prune(out);
  if (origin && at.lengthSq() > 0) {
    for (const c of [...out.children]) {
      // A animação grava a posição do osso solto na cena: quem anda é um grupo por fora dele.
      if (c instanceof THREE.Bone) {
        const group = new THREE.Group();
        group.name = `${c.name}_origem`;
        out.add(group);
        group.add(c);
        group.position.sub(at);
      } else c.position.sub(at);
    }
  }
}

// Animação de quem não saiu fica de fora.
export function keepClips(out: THREE.Scene) {
  const here = new Set<string>();
  out.traverse((o) => void here.add(o.name));
  out.animations = out.animations
    .map((c) => new THREE.AnimationClip(c.name, c.duration, c.tracks.filter((t) => here.has(t.name.split(".")[0]))))
    .filter((c) => c.tracks.length > 0);
}
