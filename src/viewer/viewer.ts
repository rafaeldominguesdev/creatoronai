import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { TransformControls } from "three/examples/jsm/controls/TransformControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

type Vec3 = [number, number, number];
type View = "front" | "back" | "left" | "right" | "top" | "bottom" | "iso";

interface RenderJob {
  id: number;
  scene: unknown;
  views: View[];
  width: number;
  height: number;
  target?: string;
  animation?: string;
  time?: number;
  bones?: boolean;
}

declare global {
  interface Window {
    creator: {
      onScene(fn: (data: unknown) => void): void;
      onRender(fn: (job: RenderJob) => void): void;
      rendered(id: number, result: string[] | { error: string }): void;
      userEdit(edit: { name: string; position: Vec3; rotation: Vec3; scale: Vec3 }): void;
      onStandalone(fn: (bin: string) => void): void;
    };
  }
}

const mode = new URLSearchParams(location.search).get("mode") ?? "viewer";
const loader = new THREE.ObjectLoader();

// Palco: luz, ambiente e chão. O conteúdo da IA entra em "content" e é trocado a cada sincronização.
function makeStage(renderer: THREE.WebGLRenderer) {
  const world = new THREE.Scene();
  world.background = new THREE.Color("#1a1d22");
  const pmrem = new THREE.PMREMGenerator(renderer);
  world.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  const sun = new THREE.DirectionalLight("#ffffff", 1.6);
  sun.position.set(3, 5, 4);
  world.add(sun, new THREE.HemisphereLight("#dfe6ff", "#2a2420", 0.6));
  const grid = new THREE.GridHelper(10, 20, "#3a404a", "#262a31");
  grid.name = "__grid";
  world.add(grid);
  const content = new THREE.Group();
  content.name = "__content";
  world.add(content);
  return { world, content, grid };
}

// Troca o conteúdo e devolve as animações que vieram junto.
function loadInto(content: THREE.Group, data: unknown): THREE.AnimationClip[] {
  for (const child of [...content.children]) child.removeFromParent();
  const loaded = loader.parse(data as any);
  for (const child of [...loaded.children]) content.add(child);
  return loaded.animations;
}

// Ossos desenhados por cima de tudo, pra a IA e a pessoa verem as juntas.
function boneHelper(content: THREE.Object3D): THREE.SkeletonHelper | null {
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

const toDeg = (e: THREE.Euler): Vec3 => [e.x, e.y, e.z].map((r) => Number(THREE.MathUtils.radToDeg(r).toFixed(3))) as Vec3;
const round = (v: THREE.Vector3): Vec3 => [v.x, v.y, v.z].map((n) => Number(n.toFixed(4))) as Vec3;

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
function frame(camera: THREE.PerspectiveCamera, box: THREE.Box3, view: View) {
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  const radius = Math.max(sphere.radius, 0.01);
  const fov = THREE.MathUtils.degToRad(camera.fov);
  const fit = Math.min(fov, 2 * Math.atan(Math.tan(fov / 2) * camera.aspect));
  const dist = (radius / Math.sin(fit / 2)) * 1.08;
  const dir = new THREE.Vector3(...viewDirs[view]).normalize();
  camera.up.set(0, 1, 0);
  if (view === "top") camera.up.set(0, 0, -1);
  if (view === "bottom") camera.up.set(0, 0, 1);
  camera.position.copy(sphere.center).addScaledVector(dir, dist);
  camera.near = dist / 100;
  camera.far = dist * 100;
  camera.lookAt(sphere.center);
  camera.updateProjectionMatrix();
}

function startRenderMode() {
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const { world, content, grid } = makeStage(renderer);
  const camera = new THREE.PerspectiveCamera(35, 1, 0.01, 1000);

  window.creator.onRender((job) => {
    let helper: THREE.SkeletonHelper | null = null;
    try {
      const clips = loadInto(content, job.scene);
      if (job.animation) {
        const clip = clips.find((c) => c.name === job.animation);
        if (!clip) throw new Error(`Não existe animação chamada "${job.animation}"`);
        const mixer = new THREE.AnimationMixer(content);
        // Sem LoopOnce, pedir o último instante dá a volta e mostra a pose do começo.
        mixer.clipAction(clip).setLoop(THREE.LoopOnce, 1).play().clampWhenFinished = true;
        mixer.setTime(Math.min(job.time ?? 0, clip.duration));
      }
      if (job.bones) {
        helper = boneHelper(content);
        if (helper) world.add(helper);
      }
      let subject: THREE.Object3D = content;
      if (job.target) {
        const found = content.getObjectByName(job.target);
        if (!found) throw new Error(`Não existe objeto chamado "${job.target}"`);
        subject = found;
        // Só o alvo aparece; o resto sairia na frente da câmera.
        content.traverse((o) => (o.visible = false));
        found.traverseAncestors((o) => (o.visible = true));
        found.traverse((o) => (o.visible = true));
      }
      world.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(subject);
      if (box.isEmpty()) throw new Error("Não há nada pra fotografar: a cena está vazia.");
      // Chão no tamanho do objeto, pra dar noção de escala sem tomar a imagem.
      const size = box.getSize(new THREE.Vector3());
      const span = Math.max(size.x, size.z, size.y, 0.1) * 3;
      grid.scale.setScalar(span / 10);

      renderer.setSize(job.width, job.height, false);
      camera.aspect = job.width / job.height;
      const pngs: string[] = [];
      for (const view of job.views) {
        frame(camera, box, view);
        renderer.render(world, camera);
        pngs.push(renderer.domElement.toDataURL("image/png").split(",")[1]);
      }
      window.creator.rendered(job.id, pngs);
    } catch (err) {
      window.creator.rendered(job.id, { error: err instanceof Error ? err.message : String(err) });
    } finally {
      helper?.removeFromParent();
      helper?.dispose();
    }
  });
}

function startViewerMode() {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  document.body.appendChild(renderer.domElement);
  const { world, content } = makeStage(renderer);

  const camera = new THREE.PerspectiveCamera(40, 1, 0.01, 1000);
  camera.position.set(2.5, 2, 3);
  const orbit = new OrbitControls(camera, renderer.domElement);
  orbit.target.set(0, 0.5, 0);
  orbit.enableDamping = true;

  const gizmo = new TransformControls(camera, renderer.domElement);
  world.add(gizmo.getHelper());
  gizmo.addEventListener("dragging-changed", (e) => {
    orbit.enabled = !e.value;
    // Mexer com o mouse muda a pose de repouso; a animação tocando brigaria com isso.
    if (e.value) playClip("");
    const obj = gizmo.object;
    if (!e.value && obj) {
      window.creator.userEdit({ name: obj.name, position: round(obj.position), rotation: toDeg(obj.rotation), scale: round(obj.scale) });
    }
  });

  const label = document.getElementById("sel")!;
  const empty = document.getElementById("empty")!;
  let selected: string | null = null;

  function select(obj: THREE.Object3D | null) {
    selected = obj?.name ?? null;
    if (obj) gizmo.attach(obj);
    else gizmo.detach();
    label.textContent = selected ? `Selecionado: ${selected}` : "";
  }

  // Enquanto a IA monta, a câmera acompanha o objeto; quando a pessoa mexe na câmera, ela manda.
  let userCamera = false;
  orbit.addEventListener("start", () => (userCamera = true));
  const animSelect = document.getElementById("anim") as HTMLSelectElement;
  let clips: THREE.AnimationClip[] = [];
  let mixer: THREE.AnimationMixer | null = null;
  let bones: THREE.SkeletonHelper | null = null;
  const clock = new THREE.Clock();

  function playClip(name: string) {
    animSelect.value = name;
    if (mixer) {
      mixer.stopAllAction();
      // Parar a animação não desfaz a pose; volta os ossos pra posição de repouso.
      content.traverse((o) => {
        if (o instanceof THREE.SkinnedMesh) o.skeleton.pose();
      });
    }
    mixer = null;
    const clip = clips.find((c) => c.name === name);
    if (!clip) return;
    mixer = new THREE.AnimationMixer(content);
    mixer.clipAction(clip).play();
  }
  animSelect.addEventListener("change", () => playClip(animSelect.value));

  window.creator.onScene((data) => {
    const playing = animSelect.value;
    clips = loadInto(content, data);
    animSelect.innerHTML = "";
    for (const [value, text] of [["", "Pose de repouso"], ...clips.map((c) => [c.name, c.name])]) {
      animSelect.add(new Option(text, value));
    }
    animSelect.style.display = clips.length ? "" : "none";
    playClip(clips.some((c) => c.name === playing) ? playing : "");
    bones?.removeFromParent();
    bones?.dispose();
    bones = boneHelper(content);
    if (bones) world.add(bones);
    select(selected ? content.getObjectByName(selected) ?? null : null);
    world.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(content);
    empty.style.display = box.isEmpty() ? "flex" : "none";
    if (box.isEmpty()) userCamera = false;
    else if (!userCamera) {
      frame(camera, box, "iso");
      orbit.target.copy(box.getCenter(new THREE.Vector3()));
    }
  });

  // Clique sem arrastar seleciona; clique no vazio desmarca.
  const ray = new THREE.Raycaster();
  let down: { x: number; y: number } | null = null;
  renderer.domElement.addEventListener("pointerdown", (e) => (down = { x: e.clientX, y: e.clientY }));
  renderer.domElement.addEventListener("pointerup", (e) => {
    if (!down || gizmo.dragging) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    down = null;
    if (moved > 4) return;
    const rect = renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hit = ray.intersectObjects(content.children, true)[0];
    // Peça presa em osso: seleciona o osso, que é o que gira na junta.
    const bone = hit?.object.userData.bone ? content.getObjectByName(hit.object.userData.bone) : undefined;
    select(bone ?? hit?.object ?? null);
  });

  const buttons = document.querySelectorAll<HTMLButtonElement>("#bar button");
  function setMode(m: "translate" | "rotate" | "scale") {
    gizmo.setMode(m);
    buttons.forEach((b) => b.classList.toggle("on", b.dataset.mode === m));
  }
  buttons.forEach((b) => b.addEventListener("click", () => setMode(b.dataset.mode as any)));
  // Aberto sem o Claude Code: explica como ligar, em vez de uma cena vazia sem saída.
  window.creator.onStandalone((bin) => {
    empty.innerHTML = "";
    buttons.forEach((b) => (b.style.display = "none"));
    const box = document.createElement("div");
    box.className = "connect";
    const title = document.createElement("p");
    title.textContent = "O CreatorOnAI é usado pelo Claude Code. Pra ligar, rode no terminal:";
    const cmd = document.createElement("code");
    cmd.textContent = `claude mcp add creatoronai -- ${bin}`;
    const after = document.createElement("p");
    after.textContent = "Depois abra o Claude Code e peça, por exemplo: \"faz uma espada low-poly pro meu jogo\".";
    box.append(title, cmd, after);
    empty.append(box);
  });
  window.addEventListener("keydown", (e) => {
    if (e.key === "w") setMode("translate");
    if (e.key === "e") setMode("rotate");
    if (e.key === "r") setMode("scale");
    if (e.key === "Escape") select(null);
  });

  function resize() {
    const w = window.innerWidth;
    const h = window.innerHeight - 36;
    renderer.setSize(w, h);
    renderer.domElement.style.marginTop = "36px";
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  window.addEventListener("resize", resize);
  resize();

  renderer.setAnimationLoop(() => {
    mixer?.update(clock.getDelta());
    orbit.update();
    renderer.render(world, camera);
  });
}

if (mode === "render") startRenderMode();
else startViewerMode();
