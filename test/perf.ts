// Mede o app com cena pesada: abrir, mover, desfazer, selecionar, foto, exportar e memória. Não entra no npm test.
// Uso: npx tsx test/perf.ts [pecas-pesadas|muitas-pecas]
import { execSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import * as THREE from "three";
import { connect } from "./helpers.js";

const only = process.argv[2];
const scenes: Record<string, { pieces: number; segments: number }> = {
  "pecas-pesadas": { pieces: 60, segments: 130 },
  "muitas-pecas": { pieces: 3000, segments: 12 },
};

function build(name: string) {
  const { pieces, segments } = scenes[name];
  const scene = new THREE.Scene();
  let tris = 0;
  for (let i = 0; i < pieces; i++) {
    const geo = new THREE.SphereGeometry(0.4 + (i % 7) * 0.01, segments, segments / 2);
    tris += geo.index!.count / 3;
    const plain = new THREE.BufferGeometry();
    for (const [k, a] of Object.entries(geo.attributes)) plain.setAttribute(k, a);
    plain.setIndex(geo.index);
    const mesh = new THREE.Mesh(plain, new THREE.MeshStandardMaterial({ color: new THREE.Color().setHSL((i % 12) / 12, 0.4, 0.5) }));
    mesh.name = `peca_${i}`;
    mesh.userData = { shape: "mesh", base: "sphere", flat: false };
    const side = Math.ceil(Math.sqrt(pieces));
    mesh.position.set((i % side) - side / 2, 0.5, Math.floor(i / side) - side / 2);
    scene.add(mesh);
  }
  const path = resolve(`out/perf-${name}.creator`);
  writeFileSync(path, JSON.stringify({ format: "creatoronai-projeto", version: 1, savedAt: "", scene: scene.toJSON(), animations: [] }));
  return { path, tris: Math.round(tris) };
}

// Memória dos processos do app, que têm a pasta de dados do teste ou são filhos dele.
function memory(pid: number): string {
  const rows = execSync("ps -axo pid=,ppid=,rss=").toString().trim().split("\n").map((l) => l.trim().split(/\s+/).map(Number));
  const mine = new Set([pid]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const [p, parent] of rows) if (mine.has(parent) && !mine.has(p)) grew = Boolean(mine.add(p));
  }
  const list = rows.filter(([p]) => mine.has(p)).map((r) => Math.round(r[2] / 1024));
  return `${list.reduce((a, b) => a + b, 0)} (${list.join(" + ")})`;
}

for (const name of Object.keys(scenes)) {
  if (only && only !== name) continue;
  const { path, tris } = build(name);
  console.log(`\n${name}: ${scenes[name].pieces} peças, ${tris.toLocaleString("pt-BR")} triângulos`);
  const app = await connect();
  const pid = (app.client.transport as unknown as { pid: number }).pid;
  const time = async (label: string, tool: string, args: Record<string, unknown>, times = 1) => {
    const t = performance.now();
    for (let i = 0; i < times; i++) await app.must(tool, args);
    console.log(`  ${label}: ${Math.round((performance.now() - t) / times)} ms`);
  };
  await app.must("get_project");
  await new Promise((r) => setTimeout(r, 1500));
  console.log(`  memória vazio: ${memory(pid)} MB`);
  await time("abrir", "open_project", { path });
  await time("mover uma peça (1ª vez)", "update_object", { name: "peca_1", position: [0, 2, 0] });
  await time("mover uma peça", "update_object", { name: "peca_1", position: [0, 3, 0] }, 5);
  await time("desfazer", "undo", {}, 3);
  await time("foto", "render_view", { views: ["iso"] });
  await time("foto de novo", "render_view", { views: ["iso"] });
  await time("exportar", "export_glb", { path: resolve(`out/perf-${name}.glb`) });
  await time("exportar leve", "export_glb", { path: resolve(`out/perf-${name}-leve.glb`), light: true });
  await time("salvar", "save_project", { path: resolve(`out/perf-${name}-salvo.creator`) });
  // A cópia automática sai sozinha 2 s depois de uma mudança: enquanto grava, o app tem que responder.
  await app.must("update_object", { name: "peca_1", position: [0, 4, 0] });
  let worst = 0;
  for (const end = performance.now() + 6000; performance.now() < end; ) {
    const t = performance.now();
    await app.must("get_selection");
    worst = Math.max(worst, performance.now() - t);
    await new Promise((r) => setTimeout(r, 20));
  }
  console.log(`  pior espera durante a cópia automática: ${Math.round(worst)} ms`);
  console.log(`  memória do app: ${memory(pid)} MB`);
  await app.client.close();

  // A janela: tempo entre o pedido e a cena nova na tela, e os quadros parada.
  const script = join(mkdtempSync(join(tmpdir(), "creatoronai-perf-")), "passos.js");
  writeFileSync(
    script,
    `(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      let seen = 0;
      window.creator.onScene(() => (seen = performance.now()));
      const act = async (label, fn) => {
        const t = performance.now();
        seen = 0;
        await fn();
        while (!seen) await wait(5);
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        return label + ": " + Math.round(performance.now() - t) + " ms";
      };
      const run = (t, a) => window.creator.invoke(t, a);
      const out = [];
      out.push(await act("abrir na janela", () => run("open_project", { path: ${JSON.stringify(path)} })));
      await wait(1500);
      out.push(await act("mover na janela", () => run("update_object", { name: "peca_1", position: [0, 2, 0] })));
      out.push(await act("mover de novo", () => run("update_object", { name: "peca_1", position: [0, 3, 0] })));
      out.push(await act("desfazer na janela", () => run("undo", {})));
      const t = performance.now();
      document.querySelector('#outliner [data-name="peca_3"]').click();
      out.push("selecionar: " + Math.round(performance.now() - t) + " ms");
      await wait(500);
      const gaps = [];
      let last = performance.now();
      for (let i = 0; i < 90; i++) { await new Promise((r) => requestAnimationFrame(r)); gaps.push(performance.now() - last); last = performance.now(); }
      gaps.sort((a, b) => a - b);
      out.push("quadro parado: meio " + gaps[45].toFixed(1) + " ms, pior " + gaps[89].toFixed(1) + " ms");
      const turn = [];
      last = performance.now();
      for (let i = 0; i < 60; i++) { window.__idle.wake(100); await new Promise((r) => requestAnimationFrame(r)); turn.push(performance.now() - last); last = performance.now(); }
      turn.sort((a, b) => a - b);
      out.push("quadro com a mão na cena: meio " + turn[30].toFixed(1) + " ms");
      return out;
    })()`,
  );
  const data = mkdtempSync(join(tmpdir(), "creatoronai-perf-dados-"));
  const child = spawn("node_modules/.bin/electron", ["dist/main.js"], {
    stdio: ["ignore", "ignore", "pipe"],
    env: { ...process.env, CREATORONAI_UI_SCRIPT: script, CREATORONAI_VIEWER_HIDDEN: "1", CREATORONAI_USER_DATA: data },
  });
  let err = "";
  child.stderr.on("data", (d) => (err += d));
  const timer = setTimeout(() => child.kill(), 180000);
  await new Promise((r) => child.on("exit", r));
  clearTimeout(timer);
  rmSync(data, { recursive: true, force: true });
  const line = err.split("\n").find((l) => l.startsWith("UI-RESULT "));
  const result = line ? JSON.parse(line.slice(10)) : err;
  console.log(Array.isArray(result) ? result.map((l) => `  ${l}`).join("\n") : result);
}
