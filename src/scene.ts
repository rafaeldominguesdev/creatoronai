import "./polyfills.js";
import { writeFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import * as THREE from "three";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";

export const scene = new THREE.Scene();

export interface BoxOptions {
  name: string;
  size: [number, number, number];
  position: [number, number, number];
  color: string;
}

export function addBox(opts: BoxOptions): THREE.Mesh {
  if (scene.getObjectByName(opts.name)) {
    throw new Error(`Já existe um objeto chamado "${opts.name}"`);
  }
  const geometry = new THREE.BoxGeometry(...opts.size);
  const material = new THREE.MeshStandardMaterial({ color: opts.color });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = opts.name;
  mesh.position.set(...opts.position);
  scene.add(mesh);
  return mesh;
}

export function describeScene(): string {
  if (scene.children.length === 0) return "A cena está vazia.";
  return scene.children
    .map((obj) => {
      const p = obj.position;
      return `- ${obj.name} (${obj.type}) em [${p.x}, ${p.y}, ${p.z}]`;
    })
    .join("\n");
}

export async function exportGlb(path: string): Promise<{ path: string; bytes: number }> {
  const exporter = new GLTFExporter();
  const result = await exporter.parseAsync(scene, { binary: true });
  const buffer = Buffer.from(result as ArrayBuffer);
  const full = resolve(path);
  await mkdir(dirname(full), { recursive: true });
  await writeFile(full, buffer);
  return { path: full, bytes: buffer.byteLength };
}
