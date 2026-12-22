import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

export type Vec3 = [number, number, number];
export type View = "front" | "back" | "left" | "right" | "top" | "bottom" | "iso";

// Guarda as malhas da última cena: as que não mudaram chegam só com o número e são reaproveitadas.
class SceneLoader extends THREE.ObjectLoader {
  private last: Record<string, THREE.BufferGeometry> = {};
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
    },
    vertexShader: `
      varying vec3 vWorld;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: `
      uniform vec3 minor; uniform vec3 major; uniform vec3 axisX; uniform vec3 axisZ; uniform float fade;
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
        gl_FragColor = vec4(col, a);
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
  world.add(new THREE.HemisphereLight("#dfe7ff", "#3a3430", 0.55));

  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: 0.38, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 8 }));
  shadow.receiveShadow = true;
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
  }

  return { world, content, grid, shadow, sun, fitShadow };
}

// Troca o conteúdo e devolve as animações que vieram junto.
export function loadInto(content: THREE.Group, data: unknown): THREE.AnimationClip[] {
  for (const child of [...content.children]) child.removeFromParent();
  const loaded = loader.parse(data as any);
  for (const child of [...loaded.children]) content.add(child);
  content.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  return loaded.animations;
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
