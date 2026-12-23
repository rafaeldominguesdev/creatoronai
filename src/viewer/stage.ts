import * as THREE from "three";
import { receiveScene } from "../changes.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

export type Vec3 = [number, number, number];
export type View = "front" | "back" | "left" | "right" | "top" | "bottom" | "iso";

// Guarda as malhas da última cena: as que não mudaram chegam só com o número e são reaproveitadas.
class SceneLoader extends THREE.ObjectLoader {
  private last: Record<string, THREE.BufferGeometry> = {};
  geometry(uuid: string) {
    return this.last[uuid];
  }
  private looks = new Map<string, THREE.Material>();
  // Materiais de aparência igual viram um só, que continua o mesmo de uma cena pra outra:
  // refazer e trocar milhares deles custava mais que o resto da cena.
  parseMaterials(json: any, ...rest: any[]): any {
    const fresh: any[] = [];
    const same = new Map<string, string[]>();
    for (const m of (json ?? []) as any[]) {
      const own = m.userData;
      if (m.type !== "MeshStandardMaterial" || own?.smart || own?.painted || own?.pictures) {
        fresh.push(m);
        continue;
      }
      const { uuid, ...look } = m;
      const text = JSON.stringify(look);
      const ids = same.get(text);
      if (ids) ids.push(uuid);
      else {
        same.set(text, [uuid]);
        if (!this.looks.has(text)) fresh.push(m);
      }
    }
    const map = (super.parseMaterials as any)(fresh, ...rest) as Record<string, any>;
    const looks = new Map<string, THREE.Material>();
    for (const [text, ids] of same) {
      const material = this.looks.get(text) ?? map[ids[0]];
      looks.set(text, material);
      for (const id of ids) map[id] = material;
    }
    this.looks = looks;
    return map;
  }
  parseGeometries(json: any, ...rest: any[]): any {
    const list = (json ?? []) as { uuid: string; known?: boolean }[];
    const map = (super.parseGeometries as any)(list.filter((g) => !g.known), ...rest) as Record<string, any>;
    for (const g of list) {
      if (!g.known) continue;
      if (!this.last[g.uuid]) throw new Error(`Malha ${g.uuid} não chegou na janela`);
      map[g.uuid] = this.last[g.uuid];
    }
    this.last = map;
    return map;
  }
}
const loader = new SceneLoader();
// Malha que veio na cena sem aparecer (a de origem de uma peça com modificadores).
export const sentGeometry = (uuid: string): THREE.BufferGeometry | undefined => loader.geometry(uuid);

// Grade infinita desenhada no shader: linhas finas a cada 10 cm, fortes a cada metro, eixos X e Z coloridos, some com a distância.
function makeGrid(): THREE.Mesh {
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    // Um chão feito em y=0 cobre a grade em vez de brigar com ela.
    polygonOffset: true,
    polygonOffsetFactor: 2,
    polygonOffsetUnits: 8,
    extensions: { derivatives: true } as any,
    uniforms: {
      minor: { value: new THREE.Color("#262629") },
      major: { value: new THREE.Color("#3a3a3f") },
      axisX: { value: new THREE.Color("#b5524c") },
      axisZ: { value: new THREE.Color("#4c76b5") },
      fade: { value: 30 },
      dim: { value: 1 },
    },
    vertexShader: `
      varying vec3 vWorld;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: `
      uniform vec3 minor; uniform vec3 major; uniform vec3 axisX; uniform vec3 axisZ; uniform float fade; uniform float dim;
      varying vec3 vWorld;
      float line(vec2 p, float size) {
        vec2 g = abs(fract(p / size - 0.5) - 0.5) / fwidth(p / size);
        return 1.0 - min(min(g.x, g.y), 1.0);
      }
      void main() {
        vec2 p = vWorld.xz;
        float a1 = line(p, 0.1) * 0.75;
        float a2 = line(p, 1.0);
        vec3 col = mix(minor, major, a2);
        float a = max(a1, a2);
        vec2 d = abs(p) / fwidth(p);
        float ax = 1.0 - min(d.y, 1.0);
        float az = 1.0 - min(d.x, 1.0);
        col = mix(col, axisX, ax);
        col = mix(col, axisZ, az);
        a = max(a, max(ax, az));
        float dist = length(vWorld.xz - cameraPosition.xz);
        a *= 1.0 - smoothstep(fade * 0.35, fade, dist);
        if (a < 0.01) discard;
        gl_FragColor = vec4(col, a * dim);
      }`,
  });
  const grid = new THREE.Mesh(new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2), material);
  grid.name = "__grid";
  grid.renderOrder = -1;
  return grid;
}

export interface Stage {
  world: THREE.Scene;
  content: THREE.Group;
  grid: THREE.Mesh;
  shadow: THREE.Mesh;
  sun: THREE.DirectionalLight;
  fitShadow(box: THREE.Box3): void;
  setAmbient(level: number): void;
}

// Palco: luz, reflexo, chão e sombra. O conteúdo vem da cena do app e entra em "content".
export function makeStage(renderer: THREE.WebGLRenderer): Stage {
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  const world = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  world.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  world.environmentIntensity = 0.55;

  const sun = new THREE.DirectionalLight("#fff6ea", 2.2);
  sun.position.set(4, 7, 5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
  world.add(sun, sun.target);
  const sky = new THREE.HemisphereLight("#dfe7ff", "#3a3430", 0.55);
  world.add(sky);

  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: 0.38, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 8 }));
  shadow.receiveShadow = true;
  // O chão invisível mostra só a sombra do sol: a de uma fogueira apareceria nele como risco preto, sem o clarão em volta.
  (shadow.material as THREE.ShadowMaterial).onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace("#include <shadowmask_pars_fragment>", THREE.ShaderChunk.shadowmask_pars_fragment.replace(/#if NUM_(SPOT|POINT)_LIGHT_SHADOWS > 0/g, "#if 0"));
  };
  shadow.name = "__shadow";
  shadow.position.y = -0.0005;
  world.add(shadow);

  const grid = makeGrid();
  world.add(grid);

  const content = new THREE.Group();
  content.name = "__content";
  world.add(content);

  // Terreno (peça larga e baixa) com vale abaixo de zero: a grade desce pra baixo dele, senão cobriria o vale.
  // Peça comum que afunda continua cortada pela grade em y=0, e assim dá pra ver que afundou.
  function fitFloor() {
    let floor = 0;
    const box = new THREE.Box3();
    const size = new THREE.Vector3();
    content.traverseVisible((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      box.setFromObject(o);
      box.getSize(size);
      const side = Math.min(size.x, size.z);
      if (box.min.y < floor && box.max.y > 0 && side >= 3 && size.y < side / 3) floor = box.min.y;
    });
    grid.position.y = floor;
    shadow.position.y = floor - 0.0005;
  }

  // A câmera de sombra acompanha o tamanho do que está na cena, pra sombra ficar nítida.
  function fitShadow(box: THREE.Box3) {
    fitFloor();
    const size = box.isEmpty() ? 2 : Math.max(box.getSize(new THREE.Vector3()).length(), 1);
    const center = box.isEmpty() ? new THREE.Vector3() : box.getCenter(new THREE.Vector3());
    const cam = sun.shadow.camera;
    cam.left = cam.bottom = -size;
    cam.right = cam.top = size;
    cam.near = 0.1;
    cam.far = size * 8;
    sun.position.copy(center).add(new THREE.Vector3(-0.45, 0.85, 0.3).normalize().multiplyScalar(size * 3));
    sun.target.position.copy(center);
    cam.updateProjectionMatrix();
    content.traverse((o) => {
      if (!(o instanceof THREE.DirectionalLight) || !o.castShadow) return;
      const reach = size + o.getWorldPosition(new THREE.Vector3()).distanceTo(center);
      const c = o.shadow.camera;
      c.left = c.bottom = c.near = -reach;
      c.right = c.top = c.far = reach;
      c.updateProjectionMatrix();
    });
  }

  // Noite: baixa todas as luzes do estúdio juntas, puxando pro azul do luar. Em 1, fica tudo como sempre foi.
  function setAmbient(level: number) {
    sun.intensity = 2.2 * level;
    sun.color.set("#fff6ea").lerp(new THREE.Color("#7f9cff"), (1 - level) * 0.8);
    sky.intensity = 0.55 * level;
    world.environmentIntensity = 0.55 * level;
    (grid.material as THREE.ShaderMaterial).uniforms.dim.value = 0.4 + 0.6 * level;
    world.backgroundIntensity = 0.35 + 0.65 * level;
  }

  return { world, content, grid, shadow, sun, fitShadow, setAmbient };
}

// Troca o conteúdo e devolve as animações que vieram junto.
export function loadInto(content: THREE.Group, data: unknown): THREE.AnimationClip[] {
  for (const child of [...content.children]) child.removeFromParent();
  const loaded = loader.parse(receiveScene(data));
  for (const child of [...loaded.children]) content.add(child);
  content.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  content.userData.ambient = loaded.userData.ambient;
  wireLights(content);
  return loaded.animations;
}

// Liga as luzes da cena: a direção sai do giro do objeto, e só as primeiras fazem sombra (a placa de vídeo tem limite).
const MAX_SHADOWS = 4;
export function wireLights(root: THREE.Object3D) {
  let shadows = 0;
  root.traverse((o) => {
    if (!(o instanceof THREE.Light) || !o.userData.light) return;
    if (o instanceof THREE.SpotLight || o instanceof THREE.DirectionalLight) {
      // O alvo acompanha a luz sem entrar na lista da cena.
      const target = new THREE.Object3D();
      target.position.set(0, 0, -1);
      target.parent = o;
      o.target = target;
      const update = o.updateMatrixWorld;
      o.updateMatrixWorld = function (force) {
        update.call(this, force);
        target.updateMatrixWorld(true);
      };
    }
    const shadow = (o as THREE.PointLight).shadow;
    o.castShadow = Boolean(o.userData.light.shadow) && shadows++ < MAX_SHADOWS;
    if (!o.castShadow) return;
    shadow.mapSize.setScalar(o instanceof THREE.PointLight ? 1024 : 2048);
    shadow.bias = -0.001;
    shadow.normalBias = 0.03;
    if (o instanceof THREE.DirectionalLight) return;
    shadow.camera.near = 0.05;
    shadow.camera.far = o.userData.light.range || 100;
  });
  if (!shadows) return;
  // Chama acesa não tampa a luz que está dentro dela.
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const mats = (Array.isArray(o.material) ? o.material : [o.material]) as THREE.MeshStandardMaterial[];
    if (mats.some((m) => m.emissive?.getHex())) {
      o.castShadow = false;
      o.userData.glow = true;
    }
  });
}

// Ossos desenhados por cima de tudo, pra ver as juntas.
export function boneHelper(content: THREE.Object3D): THREE.SkeletonHelper | null {
  let hasBones = false;
  content.traverse((o) => {
    if (o instanceof THREE.Bone) hasBones = true;
  });
  if (!hasBones) return null;
  const helper = new THREE.SkeletonHelper(content);
  const mat = helper.material as THREE.LineBasicMaterial;
  mat.depthTest = false;
  mat.transparent = true;
  helper.renderOrder = 999;
  return helper;
}

const viewDirs: Record<View, Vec3> = {
  front: [0, 0, 1],
  back: [0, 0, -1],
  left: [-1, 0, 0],
  right: [1, 0, 0],
  top: [0, 1, 0],
  bottom: [0, -1, 0],
  iso: [1, 0.8, 1],
};

// Põe a câmera olhando pro objeto pela direção pedida, longe o bastante pra caber inteiro.
export function frame(camera: THREE.PerspectiveCamera, box: THREE.Box3, view: View, margin = 1.08) {
  const center = box.getCenter(new THREE.Vector3());
  const dir = new THREE.Vector3(...viewDirs[view]).normalize();
  camera.up.set(0, 1, 0);
  if (view === "top") camera.up.set(0, 0, -1);
  if (view === "bottom") camera.up.set(0, 0, 1);
  // Menor distância em que os 8 cantos da caixa cabem no quadro (a esfera em volta desperdiçava a foto numa cena larga).
  const right = new THREE.Vector3().crossVectors(camera.up, dir).normalize();
  const up = new THREE.Vector3().crossVectors(dir, right);
  const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) / margin;
  const tanH = tanV * camera.aspect;
  let dist = 0.02;
  const corner = new THREE.Vector3();
  for (let i = 0; i < 8; i++) {
    corner.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(center);
    dist = Math.max(dist, corner.dot(dir) + Math.max(Math.abs(corner.dot(right)) / tanH, Math.abs(corner.dot(up)) / tanV));
  }
  camera.position.copy(center).addScaledVector(dir, dist);
  camera.near = Math.max(dist / 1000, 0.001);
  camera.far = dist * 200;
  camera.lookAt(center);
  camera.updateProjectionMatrix();
  return center;
}
