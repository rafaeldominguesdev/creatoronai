import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MTLLoader } from "three/examples/jsm/loaders/MTLLoader.js";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import { PLYLoader } from "three/examples/jsm/loaders/PLYLoader.js";
import { USDLoader } from "three/examples/jsm/loaders/USDLoader.js";
import { bring } from "../formats/bring.js";
import { frame, makeStage, type View } from "../stage.js";
import type { Files } from "./gltf.js";

// Foto do que está no arquivo, sem passar pela cena do app.
export async function photograph(kind: string, bytes: Uint8Array<ArrayBuffer>, files: Files, views: View[]): Promise<string[]> {
  const urls: string[] = [];
  const manager = new THREE.LoadingManager();
  // Só o que está no computador: um modelo baixado não busca nada na internet.
  manager.setURLModifier((url) => {
    if (/^(blob|data):/.test(url)) return url;
    const name = url.replace(/^\.\//, "");
    const data = files[name] ?? files[decodeURIComponent(name)];
    if (!data) return "data:,";
    urls.push(URL.createObjectURL(new Blob([data as Uint8Array<ArrayBuffer>])));
    return urls.at(-1)!;
  });
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  try {
    const idle = new Promise<void>((done) => {
      manager.onLoad = done;
      setTimeout(done, 15000);
    });
    manager.itemStart("modelo");
    const root = await open(kind, bytes, files, manager);
    manager.itemEnd("modelo");
    await idle;
    // Colisão e versões de longe não aparecem no jogo.
    root.traverse((o) => {
      if (/-(conv)?colonly$/.test(o.name) || o.userData.lodLevel) o.visible = false;
      if (o instanceof THREE.SkinnedMesh) o.frustumCulled = false;
    });
    const { world, content, fitShadow } = makeStage(renderer);
    world.background = new THREE.Color("#141416");
    content.add(root);
    world.updateMatrixWorld(true);
    const box = new THREE.Box3();
    root.traverseVisible((o) => void (o instanceof THREE.Mesh && box.union(new THREE.Box3().setFromObject(o))));
    if (box.isEmpty()) throw new Error("não há nada pra mostrar");
    fitShadow(box);
    renderer.setSize(512, 512, false);
    const camera = new THREE.PerspectiveCamera(35, 1, 0.01, 1000);
    return views.map((v) => {
      frame(camera, box, v);
      renderer.render(world, camera);
      return renderer.domElement.toDataURL("image/png").split(",")[1];
    });
  } finally {
    for (const u of urls) URL.revokeObjectURL(u);
    renderer.dispose();
    renderer.forceContextLoss();
  }
}

async function open(kind: string, bytes: Uint8Array<ArrayBuffer>, files: Files, manager: THREE.LoadingManager): Promise<THREE.Object3D> {
  const buffer = bytes.slice().buffer;
  if (kind === "obj") {
    const text = new TextDecoder().decode(bytes);
    const loader = new OBJLoader(manager);
    const name = /^mtllib (.+?)\s*$/m.exec(text)?.[1];
    if (name && files[name]) loader.setMaterials(new MTLLoader(manager).parse(new TextDecoder().decode(files[name]!), ""));
    return loader.parse(text);
  }
  if (kind === "ply") {
    // O importador junta as cores numa só; na foto valem as do arquivo, ponto por ponto.
    const geo = new PLYLoader().parse(buffer);
    if (!geo.getAttribute("normal")) geo.computeVertexNormals();
    return new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: Boolean(geo.getAttribute("color")), roughness: 0.8 }));
  }
  if (kind === "usdz") return new USDLoader(manager).parse(buffer) as THREE.Group;
  const data = kind === "glb" || kind === "gltf" ? buffer : ((await bring(kind, bytes)).glb.slice().buffer as ArrayBuffer);
  return (await new GLTFLoader(manager).parseAsync(kind === "gltf" ? new TextDecoder().decode(bytes) : data, "")).scene;
}
