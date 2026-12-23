import * as THREE from "three";
import { createTrash } from "./trash.js";
import { boneHelper, frame, loadInto, makeStage, wireLights, type View } from "./stage.js";
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { applyTextures } from "./textures.js";
import { receivePictures } from "./pictures.js";
import { addTangents } from "./tangents.js";
import { showChecker } from "./checker.js";
import { startWork } from "./work.js";
import { packSmart } from "./light-atlas.js";
import { isCollider } from "../collision.js";
import { addLevels, previewLevel } from "../lod.js";
import { simplifyReady } from "../simplify.js";
import { exportWith } from "./export-extra.js";
import { colliderLines } from "./collision-view.js";
import type { PictureSet } from "../picture-types.js";
import { factsOfRoot, resized } from "./check/root.js";

export interface RenderJob {
  id: number;
  scene: unknown;
  views: View[];
  width: number;
  height: number;
  target?: string;
  animation?: string;
  time?: number;
  bones?: boolean;
  lod?: number;
  collision?: boolean;
  checker?: boolean;
  around?: boolean;
  grid?: boolean;
}

// Janela escondida que tira as fotos que a IA pede.
export function startRenderMode() {
  startWork();
  // Exportação: monta a cena pronta, desenha as texturas e gera o .glb aqui, onde existe canvas.
  const loader = new THREE.ObjectLoader();
  window.creator.onExport(async ({ id, scene, light, format, base, sizeMm, textures, textureSize }) => {
    try {
      await receivePictures(scene);
      const root = loader.parse(scene as any);
      wireLights(root);
      applyTextures(root);
      if (light) packSmart(root);
      await simplifyReady;
      // Colisão e versões de longe só existem pra engine: nos outros formatos virariam peças a mais.
      if (format === "glb" || format === "gltf") addLevels(root);
      else {
        const extra: THREE.Object3D[] = [];
        root.traverse((o) => void (isCollider(o.name) && extra.push(o)));
        for (const o of extra) o.removeFromParent();
      }
      // A receita da pintura só serve no app; no arquivo já foi a imagem.
      root.traverse((o) => {
        delete o.userData.paint;
        delete o.userData.lod;
        delete o.userData.collision;
        if (!(o instanceof THREE.Mesh)) return;
        delete o.geometry.userData.detail;
        for (const m of [o.material].flat() as THREE.Material[]) delete m.userData.painted;
      });
      // Mapa de relevo precisa de tangentes; calculadas aqui, a Godot e a Unity mostram o mesmo relevo.
      const ready = new Set<THREE.BufferGeometry>();
      root.traverse((o) => {
        // Malha dividida por várias cópias só precisa ser preparada uma vez.
        if (!(o instanceof THREE.Mesh) || ready.has(o.geometry)) return;
        const mats = (Array.isArray(o.material) ? o.material : [o.material]) as THREE.MeshStandardMaterial[];
        // Peça com UV própria: junta os vértices repetidos, que só pesam no arquivo (os triângulos não mudam).
        if (mats.some((m) => m.userData?.smart)) o.geometry = mergeVertices(o.geometry, 1e-6);
        const geo = o.geometry as THREE.BufferGeometry;
        ready.add(geo);
        if (!mats.some((m) => m.normalMap) || !geo.getAttribute("uv") || !geo.getAttribute("normal")) return;
        if (!geo.index) geo.setIndex(Array.from({ length: geo.getAttribute("position").count }, (_, i) => i));
        // Relevo de fora com o verde pra cima: a tangente vira junto.
        const done = new Set<number>();
        const ranges = geo.groups.length ? geo.groups : [{ start: 0, count: geo.index!.count, materialIndex: 0 }];
        for (const g of ranges) {
          const set = mats[g.materialIndex ?? 0]?.userData?.pictures as PictureSet | undefined;
          if (!set?.normal || set.greenDown) continue;
          for (let k = g.start; k < g.start + g.count; k++) done.add(geo.index!.getX(k));
        }
        addTangents(geo, done);
      });
      root.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        for (const m of [o.material].flat() as THREE.MeshStandardMaterial[]) {
          if (!m.userData.pictures) continue;
          delete m.userData.pictures;
          // O sentido do relevo já está na tangente; com sinal negativo o exportador viraria a imagem outra vez.
          m.normalScale.y = Math.abs(m.normalScale.x);
        }
      });
      const want = factsOfRoot(root, root.animations);
      const out = await exportWith(root, { textures, textureSize });
      const { convert } = await import("./formats/convert.js");
      window.creator.exported(id, { ...(await convert(out, { format, base, sizeMm })), want: format === "stl" && sizeMm ? resized(want, sizeMm / 1000) : want });
    } catch (err) {
      window.creator.exported(id, { error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Modelo de fora em .fbx, .stl, .ply ou .dae: vira .glb aqui, longe do processo principal, e o importador segue dele.
  window.creator.onConvert(async ({ id, kind, bytes }) => {
    try {
      const { bring } = await import("./formats/bring.js");
      window.creator.converted(id, await bring(kind, bytes));
    } catch (err) {
      window.creator.converted(id, { error: err instanceof Error ? err.message : String(err) });
    }
  });

  // O estúdio (luz, sombra, placa de vídeo) só é montado na primeira foto: exportar e converter não precisam dele.
  const day = new THREE.Color("#141416");
  let studio: { renderer: THREE.WebGLRenderer; stage: ReturnType<typeof makeStage>; trash: ReturnType<typeof createTrash> } | null = null;
  function openStudio() {
    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    const stage = makeStage(renderer);
    return { renderer, stage, trash: createTrash(stage.content) };
  }
  const camera = new THREE.PerspectiveCamera(35, 1, 0.01, 1000);

  window.creator.onRender(async (job: RenderJob) => {
    let helper: THREE.SkeletonHelper | null = null;
    const extra: THREE.Object3D[] = [];
    try {
      const { renderer, stage, trash } = (studio ??= openStudio());
      const { world, content, grid } = stage;
      await receivePictures(job.scene);
      trash.before();
      const clips = loadInto(content, job.scene);
      applyTextures(content);
      trash.after();
      if (job.checker) showChecker(content);
      const ambient = (content.userData.ambient as number | undefined) ?? 1;
      stage.setAmbient(ambient);
      world.background = day.clone().lerp(new THREE.Color("#05070d"), 1 - ambient);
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
      }
      if (job.target && !job.around) {
        // Só o alvo aparece; o resto sairia na frente da câmera.
        content.traverse((o) => (o.visible = false));
        subject.traverseAncestors((o) => (o.visible = true));
        subject.traverse((o) => (o.visible = true));
        // As luzes de fora continuam iluminando o alvo; as peças que as seguram vão pra uma camada que a câmera não vê.
        content.traverse((o) => {
          if (!(o instanceof THREE.Light)) return;
          o.visible = true;
          o.traverseAncestors((p) => {
            if (p.visible) return;
            p.visible = true;
            p.layers.set(7);
          });
        });
      }
      world.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(subject);
      if (box.isEmpty()) throw new Error("Não há nada pra fotografar: a cena está vazia.");
      stage.fitShadow(box);
      if (job.lod) {
        await simplifyReady;
        const inside = new Set<string>();
        subject.traverse((o) => inside.add(o.name));
        const levels = previewLevel(content, world, job.lod);
        for (const m of levels) if (job.target && !job.around && !inside.has(m.userData.preview)) m.visible = false;
        extra.push(...levels);
      }
      if (job.collision) {
        await simplifyReady;
        extra.push(...colliderLines(subject));
        world.add(...extra.filter((o) => !o.parent));
      }
      const radius = box.getBoundingSphere(new THREE.Sphere()).radius;
      (grid.material as THREE.ShaderMaterial).uniforms.fade.value = Math.max(radius * 8, 3);

      renderer.setSize(job.width, job.height, false);
      camera.aspect = job.width / job.height;
      grid.visible = job.grid !== false;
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
      for (const o of extra) o.removeFromParent();
      helper?.removeFromParent();
      helper?.dispose();
      studio?.trash.empty();
    }
  });
}
