import { importable } from "../formats.js";
import type { ToolResult } from "./viewer.js";

// Trazer modelo de fora: pelo menu, pela Biblioteca ou arrastando o arquivo pra dentro da janela.
interface Hooks {
  run(tool: string, args: Record<string, unknown>): Promise<ToolResult | null>;
  toast(text: string, err?: boolean): void;
  // Onde o modelo pousa: o ponto do chão pra onde a câmera olha.
  spot(): [number, number, number];
  created(res: ToolResult): void;
  // Imagem solta em cima de uma peça.
  image(path: string, x: number, y: number): Promise<void>;
}

const IMAGE = /\.(png|jpe?g|webp)$/i;
const KINDS = new RegExp(`\\.(${importable.join("|")})$`, "i");
const LIST = importable.map((k) => `.${k}`).join(", ").replace(/, (\.\w+)$/, " ou $1");

export function createImport({ run, toast, spot, created, image }: Hooks) {
  const veil = document.createElement("div");
  veil.id = "drop-veil";
  veil.hidden = true;
  const say = (picture: boolean) => {
    veil.classList.toggle("picture", picture);
    veil.innerHTML = picture ? "<p>Solte em cima da peça que vai receber a imagem</p>" : `<p>Solte pra trazer o modelo</p><span>Arquivos ${LIST}</span>`;
  };
  say(false);
  document.body.appendChild(veil);

  async function bring(path: string) {
    toast("Trazendo o modelo…");
    const res = await run("import_model", { path, position: spot() });
    if (!res) return;
    created(res);
    const text = res.content[0]?.text ?? "";
    const warning = /^Atenção: (.+)$/m.exec(text)?.[1];
    toast(warning ? `Modelo na cena, com um porém: ${warning}` : text.split("\n")[0].replace(/^Criado /, "").replace(" (veio de fora)", " na cena"), Boolean(warning));
  }

  async function choose() {
    const path = await window.creator.chooseModel();
    if (path) await bring(path);
  }

  const hasFile = (e: DragEvent) => Boolean(e.dataTransfer?.types.includes("Files"));
  // Sem isto o app trocaria a janela inteira pelo arquivo solto.
  document.addEventListener("dragover", (e) => {
    if (!hasFile(e)) return;
    e.preventDefault();
    if (veil.hidden) say(Boolean(e.dataTransfer?.items[0]?.type.startsWith("image/")));
    veil.hidden = false;
  });
  document.addEventListener("dragleave", (e) => {
    if (!e.relatedTarget) veil.hidden = true;
  });
  document.addEventListener("drop", (e) => {
    if (!hasFile(e)) return;
    e.preventDefault();
    veil.hidden = true;
    const files = [...(e.dataTransfer?.files ?? [])];
    const good = files.filter((f) => KINDS.test(f.name));
    const picture = files.find((f) => IMAGE.test(f.name));
    if (!good.length && picture) return void image(window.creator.filePath(picture), e.clientX, e.clientY);
    if (!good.length) return toast(`Este arquivo não serve aqui. Solte um modelo ${LIST}, ou uma imagem .png, .jpg ou .webp.`, true);
    void (async () => {
      for (const f of good) await bring(window.creator.filePath(f));
    })();
  });

  return { choose, bring };
}
