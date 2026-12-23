import * as THREE from "three";

// O que a cena usa da placa de vídeo. Quando chega uma cena nova, o que sobrou da anterior é solto;
// sem isto, cada mudança deixava malhas e imagens velhas na memória até fechar o app.
type Loose = { dispose(): void };

function add(set: Set<Loose>, m: THREE.Material) {
  if (set.has(m)) return;
  set.add(m);
  for (const v of Object.values(m)) if (v instanceof THREE.Texture) set.add(v);
}

// looks devolve os materiais de verdade da peça, mesmo com outro modo de visualização ligado.
export function createTrash(content: THREE.Object3D, looks: (o: THREE.Mesh) => THREE.Material[] = (o) => [o.material].flat()) {
  let used = new Set<Loose>();
  const old = new Set<Loose>();
  const gather = () => {
    const set = new Set<Loose>();
    content.traverse((o) => {
      if ((o as THREE.Light).isLight) return void ((o as THREE.PointLight).shadow && set.add(o as THREE.PointLight));
      if (!(o instanceof THREE.Mesh)) return;
      set.add(o.geometry);
      for (const m of looks(o)) add(set, m);
      if (o instanceof THREE.SkinnedMesh) set.add(o.skeleton);
    });
    return set;
  };
  return {
    // Antes de trocar a cena: o que ela tem agora, com o que mudou na mão (cor própria, malha esculpida).
    before() {
      used = gather();
    },
    after() {
      const now = gather();
      for (const x of used) if (!now.has(x)) old.add(x);
      for (const x of now) old.delete(x);
      used = now;
    },
    // Só depois de desenhar a cena nova: soltar antes faria a placa preparar de novo o material que ela já tem.
    empty() {
      if (!old.size) return;
      for (const x of old) x.dispose();
      old.clear();
    },
  };
}
