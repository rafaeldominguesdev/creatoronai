import { keys, mac } from "./keys.js";
import { redraw } from "./idle.js";
import { setEditAccent } from "./editmode.js";
import * as THREE from "three";
import type { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { TransformControls } from "three/examples/jsm/controls/TransformControls.js";
import type { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import type { OutlinePass } from "three/examples/jsm/postprocessing/OutlinePass.js";
import { icon } from "./icons.js";

// Ajustes da janela: estado, persistência, a tela e o que cada preferência muda no editor.

export type Unit = "m" | "cm";
export type Shading = "material" | "solid" | "wire" | "xray";
type Quality = "low" | "normal" | "high";

export interface Prefs {
  autoOpen: boolean;
  exportDir: string;
  exportLight: boolean;
  exportTextures: "png" | "webp";
  exportTextureSize: number;
  reopenLast: boolean;
  unit: Unit;
  accent: string;
  uiScale: number;
  reduceMotion: boolean;
  shading: Shading;
  showGrid: boolean;
  showShadow: boolean;
  fov: number;
  invertOrbit: boolean;
  zoomSpeed: number;
  quality: Quality;
  followAI: boolean;
  snapMove: boolean;
  moveStep: number;
  snapRotate: boolean;
  rotateStep: number;
  snapScale: boolean;
  scaleStep: number;
  gizmoSize: number;
  dragStep: number;
  showCursors: boolean;
  cursorNames: boolean;
  cursorTime: number;
}

export const defaults: Prefs = {
  autoOpen: true,
  exportDir: "",
  exportLight: false,
  exportTextures: "png",
  exportTextureSize: 0,
  reopenLast: false,
  unit: "m",
  accent: "orange",
  uiScale: 100,
  reduceMotion: false,
  shading: "material",
  showGrid: true,
  showShadow: true,
  fov: 40,
  invertOrbit: false,
  zoomSpeed: 1,
  quality: "normal",
  followAI: true,
  snapMove: false,
  moveStep: 0.05,
  snapRotate: false,
  rotateStep: 15,
  snapScale: false,
  scaleStep: 0.1,
  gizmoSize: 0.85,
  dragStep: 1,
  showCursors: true,
  cursorNames: true,
  cursorTime: 3.5,
};

// Cores de destaque: todas funcionam com texto grafite por cima.
const accents: { id: string; label: string; hex: string }[] = [
  { id: "orange", label: "Laranja", hex: "#ff5b1f" },
  { id: "amber", label: "Âmbar", hex: "#f2a516" },
  { id: "lime", label: "Lima ácido", hex: "#c2f03a" },
  { id: "blue", label: "Azul elétrico", hex: "#4c82ff" },
  { id: "magenta", label: "Magenta", hex: "#ff3d84" },
];

const STORE = "ajustes";

function load(): Prefs {
  try {
    return { ...defaults, ...JSON.parse(localStorage.getItem(STORE) ?? "{}") };
  } catch {
    return { ...defaults };
  }
}

export const prefs: Prefs = load();

// Unidade só de exibição: a cena, os arquivos e a IA continuam em metros.
export const isLength = (key: string) =>
  /^position\.\d$|^spec\.(width|height|depth|radius|radiusTop|radiusBottom|tube|length|bevel|size|spacing)$|^tex\.scale$|^mesh\.(distance|amount)$|^mod\.(at|offset|width|thickness|radius)$|^edit\.(distance|width|soft)$|^along\.(spacing|up|side)$|^moveStep$/.test(key);
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
// Duas casas a mais que o mostrado em cm, pra ida e volta entre unidades não perder nada.
const round8 = (n: number) => Math.round(n * 1e8) / 1e8;

export function shown(key: string, v: number): number {
  return isLength(key) && prefs.unit === "cm" ? round6(v * 100) : v;
}

// "unit" é a unidade em que o número foi escrito, quando ela pode não ser mais a atual.
export function stored(key: string, v: number, unit: Unit = prefs.unit): number {
  return isLength(key) && unit === "cm" ? round8(v / 100) : v;
}

// Passo do arrastar num campo, já na unidade mostrada; campos inteiros continuam inteiros.
export function fieldStep(key: string, step: number): number {
  const base = shown(key, step);
  return step >= 1 && !isLength(key) ? Math.max(1, Math.round(base * prefs.dragStep)) : round6(base * prefs.dragStep);
}

export function unitTag(key: string): string {
  return isLength(key) ? ` <span class="unit">${prefs.unit}</span>` : "";
}

export interface SettingsHooks {
  renderer: THREE.WebGLRenderer;
  composer: EffectComposer;
  outline: OutlinePass;
  camera: THREE.PerspectiveCamera;
  orbit: OrbitControls;
  gizmo: TransformControls;
  grid: THREE.Object3D;
  shadow: THREE.Object3D;
  setShading(mode: Shading): void;
  resize(): void;
  refresh(): void;
  toast(text: string): void;
  learn(): void;
  saving(quality: Quality): void;
}

let openFn: () => void = () => {};
export function openSettings() {
  openFn();
}

const extra: Record<string, string> = {
  palette:
    '<path d="M12 2a10 10 0 0 0 0 20c.93 0 1.65-.75 1.65-1.69 0-.44-.18-.84-.44-1.13a1.6 1.6 0 0 1-.44-1.12 1.64 1.64 0 0 1 1.67-1.67h2a5.56 5.56 0 0 0 5.55-5.55C21.97 6.01 17.46 2 12 2Z"/><circle cx="13.5" cy="6.5" r="1"/><circle cx="17.5" cy="10.5" r="1"/><circle cx="8.5" cy="7.5" r="1"/><circle cx="6.5" cy="12.5" r="1"/>',
  magnet: '<path d="m6 15-4-4 6.75-6.77a7.79 7.79 0 0 1 11 11L13 22l-4-4 6.39-6.36a2.14 2.14 0 0 0-3-3Z"/><path d="m5 8 4 4M12 15l4 4"/>',
  keyboard: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="M6 8h.01M10 8h.01M14 8h.01M18 8h.01M8 12h.01M12 12h.01M16 12h.01M7 16h10"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
  folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  external: '<path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  reset: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
  cube: '<path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5M12 22V12"/>',
};
const ic = (name: string, size = 16) =>
  extra[name]
    ? `<svg class="i" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${extra[name]}</svg>`
    : icon(name, size);

function esc(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

const num = (n: number, digits = 2) => n.toLocaleString("pt-BR", { maximumFractionDigits: digits });

// Controles de cada linha.
type Control =
  | { kind: "toggle" }
  | { kind: "seg"; options: [string | number, string][] }
  | { kind: "select"; options: [string, string][] }
  | { kind: "range"; min: number; max: number; step: number; fmt: (v: number) => string }
  | { kind: "swatches" }
  | { kind: "snap"; step: keyof Prefs; min: number; unit: () => string }
  | { kind: "folder" }
  | { kind: "action"; act: string; text: string; icon: string }
  | { kind: "html"; render: () => string };

interface Row {
  key: keyof Prefs | string;
  label: string;
  hint: string | (() => string);
  control: Control;
}

interface Group {
  title?: string;
  rows: Row[];
}

interface Section {
  id: string;
  label: string;
  icon: string;
  intro: string;
  groups: Group[];
  keys: (keyof Prefs)[];
}

const fill = (v: number, min: number, max: number) => `${((v - min) / (max - min)) * 100}%`;

export function startSettings(h: SettingsHooks) {
  let status = { standalone: true, client: null as string | null, connectCmd: "" };
  let recent: string[] = [];
  let info: Awaited<ReturnType<typeof window.creator.appInfo>> | null = null;

  const shortcuts: [string, [string, string][]][] = [
    ["Geral", [["⌘,", "Ajustes"], ["⌘Z", "Desfazer"], ["⇧⌘Z", "Refazer"], ["⌘E", "Exportar .glb"], ["Esc", "Fechar menu ou desmarcar"]]],
    ["Objetos", [["A  ⌘A", "Selecionar tudo"], ["⇧ + clique", "Somar ou tirar uma peça"], ["⇧ + arrastar", "Escolher várias com um retângulo"], ["⌘G", "Juntar num grupo"], ["⇧A", "Adicionar forma, grupo ou osso"], ["⇧D", "Duplicar"], ["X  ⌫", "Apagar"], ["Q", "Selecionar"], ["G", "Mover"], ["R", "Girar"], ["S", "Escalar"]]],
    ["Vista", [["F", "Enquadrar a seleção"], ["/", "Modo foco: só o elemento, em 360°"], ["← →", "Girar em volta (no foco)"], ["↑ ↓", "Subir e descer (no foco)"], ["1", "Frente"], ["3", "Lado"], ["7", "Topo"], ["0", "Perspectiva"], ["Z", "Trocar o modo de visualização"], ["B", "Mostrar ou esconder ossos"]]],
    ["Modo de edição", [["Tab", "Entrar ou sair"], ["1  2  3", "Vértice, aresta, face"], ["A", "Selecionar tudo ou nada"], ["⇧ + clique", "Somar ou tirar da seleção"], ["E", "Extrudar"], ["I", "Inserir"], ["⌃B", "Chanfrar"], ["⌃R", "Corte em loop"], ["X", "Apagar"], ["M", "Juntar"], ["F", "Preencher"], ["⇧N", "Virar"]]],
    ["Animação", [["Espaço", "Tocar ou pausar"]]],
    ["Campos de número", [["Arrastar X Y Z", "Muda o valor"], ["⇧ + arrastar", "Ajuste fino"], ["Enter", "Confirma"], ["Esc", "Volta ao valor anterior"]]],
  ];

  const sections: Section[] = [
    {
      id: "general",
      label: "Geral",
      icon: "sliders",
      intro: "Como o app se comporta no dia a dia.",
      keys: ["autoOpen", "unit"],
      groups: [
        {
          rows: [
            { key: "autoOpen", label: "Abrir a janela quando a IA começar a modelar", hint: mac ? "Desligado, o app trabalha escondido; clique no ícone do Dock pra ver a cena." : "Desligado, o app trabalha escondido.", control: { kind: "toggle" } },
          ],
        },
        {
          rows: [
            {
              key: "unit",
              label: "Unidade nos campos",
              hint: "Só muda o que aparece na janela. A IA e o .glb continuam em metros.",
              control: { kind: "seg", options: [["m", "Metros"], ["cm", "Centímetros"]] },
            },
          ],
        },
        {
          rows: [
            { key: "learn", label: "Aprender o básico", hint: "Um passo a passo de 1 minuto dentro do app.", control: { kind: "action", act: "learn", text: "Ver tutorial", icon: "check" } },
            { key: "resetAll", label: "Voltar tudo ao começo", hint: "Restaura todos os ajustes. Seus projetos não mudam.", control: { kind: "action", act: "reset-all", text: "Restaurar tudo", icon: "reset" } },
          ],
        },
      ],
    },
    {
      id: "export",
      label: "Exportar",
      icon: "download",
      intro: "O que já vem escolhido quando você manda o modelo pro jogo.",
      keys: ["exportDir", "exportLight", "exportTextures", "exportTextureSize"],
      groups: [
        {
          rows: [
            { key: "exportDir", label: "Pasta de exportação", hint: "Escolha a pasta do seu jogo pra não procurar toda vez.", control: { kind: "folder" } },
            { key: "exportLight", label: "Sempre exportar a versão leve", hint: "Mesma aparência, com menos polígonos e peças juntas. Não vale pra STL.", control: { kind: "toggle" } },
          ],
        },
        {
          title: "Imagens das texturas",
          rows: [
            { key: "exportTextures", label: "Tipo de imagem", hint: "WebP deixa o arquivo bem menor e abre na Godot. A Unity só lê PNG.", control: { kind: "seg", options: [["png", "PNG"], ["webp", "WebP"]] } },
            {
              key: "exportTextureSize",
              label: "Tamanho máximo",
              hint: "Menor pesa menos no jogo. 512 é bom pra celular.",
              control: { kind: "seg", options: [[0, "Original"], [2048, "2048"], [1024, "1024"], [512, "512"]] },
            },
          ],
        },
      ],
    },
    {
      id: "projects",
      label: "Projetos",
      icon: "folder",
      intro: "O que abre com o app e as cópias de segurança.",
      keys: ["reopenLast"],
      groups: [
        {
          rows: [
            { key: "reopenLast", label: "Abrir o último projeto ao iniciar", hint: "Desligado, o app começa com a cena vazia.", control: { kind: "toggle" } },
            {
              key: "recent",
              label: "Projetos recentes",
              hint: () => (recent.length ? `${recent.length} na lista. Limpar não apaga nenhum arquivo.` : "A lista está vazia."),
              control: { kind: "action", act: "clear-recent", text: "Limpar lista", icon: "x" },
            },
            { key: "copies", label: "Cópias automáticas", hint: "O app guarda uma cópia sozinho enquanto há algo sem salvar.", control: { kind: "action", act: "copies", text: "Abrir pasta", icon: "folder" } },
          ],
        },
      ],
    },
    {
      id: "appearance",
      label: "Aparência",
      icon: "palette",
      intro: "Cor de destaque, tamanho da interface e movimento.",
      keys: ["accent", "uiScale", "reduceMotion"],
      groups: [
        {
          rows: [
            { key: "accent", label: "Cor de destaque", hint: "Botões ativos, contorno da seleção e as setas das IAs.", control: { kind: "swatches" } },
            {
              key: "uiScale",
              label: "Tamanho da interface",
              hint: "Aumenta ou diminui textos e painéis da janela.",
              control: { kind: "seg", options: [[90, "90%"], [100, "100%"], [110, "110%"], [125, "125%"]] },
            },
            { key: "reduceMotion", label: "Reduzir animações", hint: "A câmera vai direto pro lugar e as transições somem.", control: { kind: "toggle" } },
          ],
        },
      ],
    },
    {
      id: "viewport",
      label: "Área 3D",
      icon: "cube",
      intro: "Como a cena aparece e como a câmera responde ao mouse.",
      keys: ["shading", "showGrid", "showShadow", "fov", "invertOrbit", "zoomSpeed", "quality", "followAI"],
      groups: [
        {
          title: "Exibição",
          rows: [
            {
              key: "shading",
              label: "Modo de visualização ao abrir",
              hint: "Material mostra as texturas; arame mostra os polígonos.",
              control: { kind: "select", options: [["material", "Material"], ["solid", "Sólido"], ["wire", "Arame"], ["xray", "Raio-X"]] },
            },
            { key: "showGrid", label: "Grade no chão", hint: () => `Linhas a cada ${prefs.unit === "cm" ? "10 cm e a cada 100 cm" : "0,1 m e a cada 1 m"}, com os eixos X e Z.`, control: { kind: "toggle" } },
            { key: "showShadow", label: "Sombra no chão", hint: "Ajuda a ver se a peça encosta no chão.", control: { kind: "toggle" } },
            {
              key: "quality",
              label: "Qualidade",
              hint: "Automática serve pra quase todo mundo: se a cena pesar, simplifica só enquanto ela se mexe. Economia poupa bateria. Alta suaviza as bordas e gasta mais.",
              control: { kind: "seg", options: [["low", "Economia"], ["normal", "Automática"], ["high", "Alta"]] },
            },
          ],
        },
        {
          title: "Câmera",
          rows: [
            { key: "fov", label: "Campo de visão", hint: "Menor parece foto de longe; maior mostra mais da cena.", control: { kind: "range", min: 20, max: 90, step: 1, fmt: (v) => `${v}°` } },
            { key: "zoomSpeed", label: "Velocidade do zoom", hint: "Quanto cada passo da rolagem aproxima.", control: { kind: "range", min: 0.25, max: 3, step: 0.25, fmt: (v) => `${num(v)}×` } },
            { key: "invertOrbit", label: "Inverter a órbita", hint: "Arrastar pra um lado gira a cena pro outro.", control: { kind: "toggle" } },
            { key: "followAI", label: "Câmera acompanha a IA", hint: "Reenquadra sozinha quando a cena muda, até você mexer na câmera.", control: { kind: "toggle" } },
          ],
        },
      ],
    },
    {
      id: "editing",
      label: "Edição",
      icon: "magnet",
      intro: "Como as peças andam quando você puxa as setas.",
      keys: ["snapMove", "moveStep", "snapRotate", "rotateStep", "snapScale", "scaleStep", "gizmoSize", "dragStep"],
      groups: [
        {
          title: "Encaixe",
          rows: [
            {
              key: "snapMove",
              label: "Mover em passos",
              hint: "A peça anda de passo em passo ao arrastar a seta.",
              control: { kind: "snap", step: "moveStep", min: 0.001, unit: () => prefs.unit },
            },
            { key: "snapRotate", label: "Girar em passos", hint: "Gira de tantos em tantos graus.", control: { kind: "snap", step: "rotateStep", min: 1, unit: () => "°" } },
            { key: "snapScale", label: "Escalar em passos", hint: "A escala muda de tanto em tanto.", control: { kind: "snap", step: "scaleStep", min: 0.01, unit: () => "×" } },
          ],
        },
        {
          rows: [
            { key: "gizmoSize", label: "Tamanho das setas", hint: "As setas e os anéis de mover, girar e mudar o tamanho.", control: { kind: "range", min: 0.5, max: 1.6, step: 0.05, fmt: (v) => `${Math.round(v * 100)}%` } },
            {
              key: "dragStep",
              label: "Passo ao arrastar campos",
              hint: keys("Arraste a letra do eixo num campo; segure ⇧ pra ir mais devagar."),
              control: { kind: "seg", options: [[0.1, "Fino"], [1, "Normal"], [10, "Grosso"]] },
            },
          ],
        },
      ],
    },
    {
      id: "ai",
      label: "IA",
      icon: "terminal",
      intro: "Como as ações do Claude aparecem na área 3D.",
      keys: ["showCursors", "cursorNames", "cursorTime"],
      groups: [
        {
          title: "Setas das IAs",
          rows: [
            { key: "showCursors", label: "Mostrar setas", hint: "Cada IA tem uma seta que voa até a peça que está mexendo.", control: { kind: "toggle" } },
            { key: "cursorNames", label: "Mostrar nome e ação", hint: "A etiqueta ao lado da seta, como “Claude criando cadeira”.", control: { kind: "toggle" } },
            {
              key: "cursorTime",
              label: "Seta some depois de",
              hint: "Tempo sem ação da IA até a seta desaparecer.",
              control: { kind: "seg", options: [[2, "2 s"], [3.5, "3,5 s"], [6, "6 s"], [10, "10 s"]] },
            },
          ],
        },
        {
          title: "Conexão",
          rows: [{ key: "connect", label: "", hint: "", control: { kind: "html", render: connectBlock } }],
        },
      ],
    },
    {
      id: "shortcuts",
      label: "Atalhos",
      icon: "keyboard",
      intro: "Os atalhos de teclado da janela, no estilo do Blender.",
      keys: [],
      groups: shortcuts.map(([title, list]) => ({
        title,
        rows: [{ key: `keys-${title}`, label: "", hint: "", control: { kind: "html", render: () => list.map(([k, l]) => `<div class="set-key"><span>${l}</span><kbd>${keys(k)}</kbd></div>`).join("") } }],
      })),
    },
    {
      id: "about",
      label: "Sobre",
      icon: "info",
      intro: "",
      keys: [],
      groups: [{ rows: [{ key: "about", label: "", hint: "", control: { kind: "html", render: aboutBlock } }] }],
    },
  ];

  function connectBlock() {
    const cmd = status.connectCmd;
    const state = status.standalone ? "Sem IA ligada agora." : `${status.client && /claude/i.test(status.client) ? "Claude Code" : status.client ?? "IA"} conectado.`;
    return (
      `<div class="set-connect"><p>Rode no terminal pra ligar o CreatorOnAI no Claude Code. ${esc(state)}</p>` +
      `<div class="set-cmd"><code id="set-cmd">${esc(cmd)}</code><button class="set-btn" id="set-copy">${ic("copy", 14)}Copiar</button></div></div>`
    );
  }

  function aboutBlock() {
    const mark = document.querySelector("#top .mark")?.outerHTML.replace('width="20" height="20"', 'width="44" height="44"') ?? "";
    const v = (k: string, val: string) => `<dt>${k}</dt><dd>${esc(val)}</dd>`;
    return (
      `<div class="set-about"><div class="set-about-head">${mark}<div><h3>CreatorOnAI</h3><p>Modelador 3D que o Claude Code opera sozinho, com uma janela pra você modelar junto.</p></div></div>` +
      `<dl>${v("Projeto original", "Rafael Domingues")}${v("Licença", "MIT")}${v("Versão", info?.version ?? "…")}${v("Ferramentas MCP", info ? String(info.tools) : "…")}${v("Electron", info?.electron ?? "…")}${v("Chromium", info?.chrome ?? "…")}${v("three.js", `r${THREE.REVISION}`)}${v("Node", info?.node ?? "…")}</dl>` +
      `<button class="set-btn" id="set-repo">${ic("external", 14)}github.com/rafaeldominguesdev/creatoronai</button></div>`
    );
  }

  // Monta a tela uma vez; o conteúdo da seção é refeito ao trocar de seção.
  const overlay = document.createElement("div");
  overlay.id = "settings";
  overlay.className = "set-overlay";
  overlay.hidden = true;
  overlay.innerHTML =
    `<div class="set-sheet" role="dialog" aria-modal="true" aria-labelledby="set-title" tabindex="-1">` +
    `<nav class="set-nav" aria-label="Seções dos ajustes"><h2 id="set-title">Ajustes</h2><div role="tablist" aria-orientation="vertical">` +
    sections.map((s) => `<button role="tab" id="set-tab-${s.id}" data-sec="${s.id}" aria-controls="set-panel" aria-selected="false" tabindex="-1">${ic(s.icon, 15)}<span>${s.label}</span></button>`).join("") +
    `</div></nav>` +
    `<div class="set-main"><button class="set-close" id="set-close" aria-label="Fechar ajustes">${icon("x", 15)}</button><div id="set-panel" class="set-panel" role="tabpanel"></div></div>` +
    `</div>`;
  document.body.appendChild(overlay);
  const sheet = overlay.querySelector<HTMLElement>(".set-sheet")!;
  const panel = overlay.querySelector<HTMLElement>("#set-panel")!;
  let current = sections[0].id;
  let lastFocus: HTMLElement | null = null;

  function controlHtml(r: Row): string {
    const id = `s-${r.key}`;
    const desc = r.hint ? `aria-describedby="${id}-h"` : "";
    const c = r.control;
    const val = prefs[r.key as keyof Prefs];
    switch (c.kind) {
      case "toggle":
        return `<input type="checkbox" role="switch" class="set-switch" id="${id}" data-pref="${r.key}" ${val ? "checked" : ""} ${desc}>`;
      case "seg":
        return `<div class="set-seg" role="radiogroup" aria-labelledby="${id}-l" ${desc}>${c.options
          .map(([v, l]) => `<button role="radio" data-pref="${r.key}" data-val="${v}" aria-checked="${String(v) === String(val)}" tabindex="${String(v) === String(val) ? 0 : -1}">${l}</button>`)
          .join("")}</div>`;
      case "select":
        return `<select class="set-select" id="${id}" data-pref="${r.key}" ${desc}>${c.options.map(([v, l]) => `<option value="${v}" ${v === val ? "selected" : ""}>${l}</option>`).join("")}</select>`;
      case "range":
        return `<div class="set-range"><input type="range" id="${id}" data-pref="${r.key}" min="${c.min}" max="${c.max}" step="${c.step}" value="${val}" style="--p:${fill(Number(val), c.min, c.max)}" ${desc}><output for="${id}">${c.fmt(Number(val))}</output></div>`;
      case "swatches":
        return `<div class="set-swatches" role="radiogroup" aria-labelledby="${id}-l" ${desc}>${accents
          .map(
            (a) =>
              `<button role="radio" data-pref="accent" data-val="${a.id}" aria-checked="${a.id === val}" aria-label="${a.label}" data-tip="${a.label}" tabindex="${a.id === val ? 0 : -1}" style="--sw:${a.hex}"></button>`,
          )
          .join("")}<span class="set-sw-name">${accents.find((a) => a.id === val)?.label ?? ""}</span></div>`;
      case "snap": {
        return (
          `<div class="set-snap"><label class="set-num"><input type="number" id="${id}-step" data-step="${c.step}" value="${shown(c.step, Number(prefs[c.step]))}" min="${shown(c.step, c.min)}" step="any" aria-label="Passo de ${r.label.toLowerCase()}" ${val ? "" : "disabled"}><span>${c.unit()}</span></label>` +
          `<input type="checkbox" role="switch" class="set-switch" id="${id}" data-pref="${r.key}" ${val ? "checked" : ""} ${desc}></div>`
        );
      }
      case "folder":
        return `<div class="set-folder"><span class="set-path" title="${esc(prefs.exportDir)}">${prefs.exportDir ? esc(prefs.exportDir.replace(/^\/Users\/[^/]+/, "~")) : "Documentos"}</span><button class="set-btn" id="s-folder">${ic("folder", 14)}Escolher…</button>${
          prefs.exportDir ? `<button class="set-btn icon" id="s-folder-clear" aria-label="Voltar pra Documentos" data-tip="Voltar pra Documentos">${icon("x", 13)}</button>` : ""
        }</div>`;
      case "action":
        return `<button class="set-btn" id="${id}" data-act="${c.act}" ${desc}>${ic(c.icon, 14)}${c.text}</button>`;
      case "html":
        return c.render();
    }
  }

  function renderPanel() {
    const s = sections.find((x) => x.id === current)!;
    overlay.querySelectorAll<HTMLButtonElement>("[data-sec]").forEach((b) => {
      const on = b.dataset.sec === current;
      b.setAttribute("aria-selected", String(on));
      b.tabIndex = on ? 0 : -1;
    });
    panel.setAttribute("aria-labelledby", `set-tab-${s.id}`);
    const groups = s.groups
      .map((g) => {
        const rows = g.rows
          .map((r) =>
            r.label
              ? `<div class="set-row"><div class="set-text"><label id="s-${r.key}-l" for="s-${r.key}">${r.label}</label><p id="s-${r.key}-h">${typeof r.hint === "function" ? r.hint() : r.hint}</p></div><div class="set-ctl">${controlHtml(r)}</div></div>`
              : `<div class="set-row set-free">${controlHtml(r)}</div>`,
          )
          .join("");
        return `${g.title ? `<h4 class="set-gtitle">${g.title}</h4>` : ""}<div class="set-group">${rows}</div>`;
      })
      .join("");
    const reset = s.keys.length ? `<div class="set-foot"><button class="set-btn" id="set-reset">${ic("reset", 14)}Restaurar padrões</button></div>` : "";
    panel.innerHTML = `<header class="set-head"><h3>${s.label}</h3>${s.intro ? `<p>${s.intro}</p>` : ""}</header>${groups}${reset}`;
    panel.scrollTop = 0;
  }

  // Aplica tudo no editor. Barato o bastante pra rodar a cada mudança.
  let appliedQuality = "";
  function apply() {
    const root = document.documentElement;
    const a = accents.find((x) => x.id === prefs.accent) ?? accents[0];
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(a.hex.slice(i, i + 2), 16));
    const rgb = `${r}, ${g}, ${b}`;
    const lift = (x: number) => Math.round(x + (255 - x) * 0.18);
    const hover = `rgb(${lift(r)}, ${lift(g)}, ${lift(b)})`;
    root.style.setProperty("--accent", a.hex);
    root.style.setProperty("--accent-weak", `rgba(${rgb}, 0.13)`);
    root.style.setProperty("--accent-line", `rgba(${rgb}, 0.5)`);
    root.style.setProperty("--accent-hover", hover);
    h.outline.visibleEdgeColor.set(a.hex);
    h.outline.hiddenEdgeColor.set(a.hex).multiplyScalar(0.4);
    setEditAccent(a.hex);

    window.creator.setZoom(prefs.uiScale / 100);
    root.classList.toggle("reduce-motion", prefs.reduceMotion);
    root.classList.toggle("no-ai-cursors", !prefs.showCursors);
    root.classList.toggle("no-ai-names", !prefs.cursorNames);

    h.grid.visible = prefs.showGrid;
    h.shadow.visible = prefs.showShadow;
    document.getElementById("tool-grid")?.setAttribute("aria-pressed", String(prefs.showGrid));
    if (h.camera.fov !== prefs.fov) {
      h.camera.fov = prefs.fov;
      h.camera.updateProjectionMatrix();
    }
    h.orbit.rotateSpeed = prefs.invertOrbit ? -1 : 1;
    h.orbit.zoomSpeed = prefs.zoomSpeed;

    // Qualidade: resolução do desenho e suavização das bordas (multiamostragem nos buffers do pós-processamento).
    const dpr = window.devicePixelRatio;
    const ratio = prefs.quality === "low" ? 1 : prefs.quality === "high" ? dpr : Math.min(dpr, 2);
    const q = `${prefs.quality}:${ratio}`;
    if (q !== appliedQuality) {
      h.saving(prefs.quality);
      appliedQuality = q;
      h.renderer.setPixelRatio(ratio);
      const rt = h.composer.renderTarget1.clone();
      rt.samples = prefs.quality === "high" ? 4 : 0;
      h.composer.reset(rt);
      h.composer.setPixelRatio(ratio);
      h.resize();
    }

    h.gizmo.setTranslationSnap(prefs.snapMove ? prefs.moveStep : null);
    h.gizmo.setRotationSnap(prefs.snapRotate ? THREE.MathUtils.degToRad(prefs.rotateStep) : null);
    h.gizmo.setScaleSnap(prefs.snapScale ? prefs.scaleStep : null);
    h.gizmo.setSize(prefs.gizmoSize);
    redraw();
  }

  // Grava no localStorage na hora e no arquivo do app logo depois (o processo principal também lê).
  let saveTimer = 0;
  function save() {
    localStorage.setItem(STORE, JSON.stringify(prefs));
    clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => void window.creator.setPrefs({ ...prefs }), 150);
  }

  function set<K extends keyof Prefs>(key: K, value: Prefs[K]) {
    if (prefs[key] === value) return;
    prefs[key] = value;
    apply();
    save();
    if (key === "shading") h.setShading(prefs.shading);
    if (key === "unit") h.refresh();
  }

  function parseVal(key: keyof Prefs, raw: string): Prefs[keyof Prefs] {
    return typeof defaults[key] === "number" ? Number(raw) : (raw as never);
  }

  // Eventos da tela
  overlay.addEventListener("click", async (e) => {
    const t = e.target as HTMLElement;
    if (t === overlay) return close();
    if (t.closest("#set-close")) return close();
    const tab = t.closest<HTMLElement>("[data-sec]");
    if (tab) {
      current = tab.dataset.sec!;
      renderPanel();
      return;
    }
    const radio = t.closest<HTMLElement>('[role="radio"][data-pref]');
    if (radio) {
      const key = radio.dataset.pref as keyof Prefs;
      set(key, parseVal(key, radio.dataset.val!) as never);
      const group = radio.parentElement!;
      group.querySelectorAll<HTMLElement>('[role="radio"]').forEach((b) => {
        b.setAttribute("aria-checked", String(b === radio));
        b.tabIndex = b === radio ? 0 : -1;
      });
      const name = group.querySelector(".set-sw-name");
      if (name) name.textContent = radio.getAttribute("aria-label");
      return;
    }
    const act = t.closest<HTMLElement>("[data-act]")?.dataset.act;
    if (act === "learn") {
      close();
      return h.learn();
    }
    if (act === "reset-all") {
      Object.assign(prefs, defaults);
      apply();
      save();
      h.setShading(prefs.shading);
      h.refresh();
      renderPanel();
      return h.toast("Todos os ajustes voltaram ao começo");
    }
    if (act === "clear-recent") {
      await window.creator.clearRecent();
      return h.toast("Lista de recentes limpa. Os arquivos continuam lá");
    }
    if (act === "copies") return void window.creator.openCopies();
    if (t.closest("#set-reset")) {
      const s = sections.find((x) => x.id === current)!;
      for (const k of s.keys) (prefs as unknown as Record<string, unknown>)[k] = defaults[k];
      apply();
      save();
      if (s.keys.includes("shading")) h.setShading(prefs.shading);
      if (s.keys.includes("unit")) h.refresh();
      renderPanel();
      overlay.querySelector<HTMLElement>("#set-reset")?.focus();
      h.toast(`${s.label}: padrões restaurados`);
      return;
    }
    if (t.closest("#s-folder")) {
      const dir = await window.creator.chooseFolder(prefs.exportDir);
      if (dir) set("exportDir", dir);
      renderPanel();
      overlay.querySelector<HTMLElement>("#s-folder")?.focus();
      return;
    }
    if (t.closest("#s-folder-clear")) {
      set("exportDir", "");
      renderPanel();
      overlay.querySelector<HTMLElement>("#s-folder")?.focus();
      return;
    }
    if (t.closest("#set-copy")) {
      await navigator.clipboard.writeText(status.connectCmd);
      h.toast("Comando copiado");
      return;
    }
    if (t.closest("#set-repo")) void window.creator.openRepo();
  });

  overlay.addEventListener("input", (e) => {
    const t = e.target as HTMLInputElement;
    if (t.type === "range" && t.dataset.pref) {
      const key = t.dataset.pref as keyof Prefs;
      const row = sections.flatMap((s) => s.groups.flatMap((g) => g.rows)).find((r) => r.key === key)!;
      if (row.control.kind === "range") {
        (t.nextElementSibling as HTMLOutputElement).textContent = row.control.fmt(Number(t.value));
        t.style.setProperty("--p", fill(Number(t.value), row.control.min, row.control.max));
      }
      set(key, Number(t.value) as never);
    }
  });

  overlay.addEventListener("change", (e) => {
    const t = e.target as HTMLInputElement | HTMLSelectElement;
    if (t instanceof HTMLInputElement && t.type === "checkbox" && t.dataset.pref) {
      set(t.dataset.pref as keyof Prefs, t.checked as never);
      // O campo do passo só vale com o encaixe ligado.
      const stepInput = t.parentElement?.querySelector<HTMLInputElement>("input[data-step]");
      if (stepInput) stepInput.disabled = !t.checked;
    } else if (t instanceof HTMLSelectElement && t.dataset.pref) {
      set(t.dataset.pref as keyof Prefs, t.value as never);
    } else if (t instanceof HTMLInputElement && t.dataset.step) {
      const key = t.dataset.step as keyof Prefs;
      const row = sections.flatMap((s) => s.groups.flatMap((g) => g.rows)).find((r) => r.control.kind === "snap" && r.control.step === key)!;
      const c = row.control as Extract<Control, { kind: "snap" }>;
      const v = stored(key, Number(t.value.replace(",", ".")));
      if (!Number.isFinite(v) || v < c.min) {
        t.value = String(shown(key, Number(prefs[key])));
        return;
      }
      set(key, v as never);
    }
  });

  // Teclado: foco preso dentro, Esc fecha, setas andam nas seções e nos grupos de opções.
  function focusables(): HTMLElement[] {
    return [...sheet.querySelectorAll<HTMLElement>('button, input, select, [tabindex="0"]')].filter((el) => !el.hasAttribute("disabled") && el.tabIndex >= 0 && el.offsetParent !== null);
  }
  addEventListener(
    "keydown",
    (e) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key === ",") {
        e.preventDefault();
        e.stopPropagation();
        return overlay.hidden ? open() : close();
      }
      if (overlay.hidden) return;
      // Com os ajustes abertos, os atalhos do editor ficam desligados.
      e.stopPropagation();
      if (e.key === "Escape") {
        e.preventDefault();
        return close();
      }
      if (e.key === "Tab") {
        const list = focusables();
        if (!list.length) return;
        const i = list.indexOf(document.activeElement as HTMLElement);
        e.preventDefault();
        list[(i + (e.shiftKey ? -1 : 1) + list.length) % list.length].focus();
        return;
      }
      const t = e.target as HTMLElement;
      if (t.getAttribute("role") === "tab" && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        e.preventDefault();
        const i = sections.findIndex((s) => s.id === current);
        current = sections[(i + (e.key === "ArrowDown" ? 1 : -1) + sections.length) % sections.length].id;
        renderPanel();
        overlay.querySelector<HTMLElement>(`[data-sec="${current}"]`)?.focus();
        return;
      }
      if (t.getAttribute("role") === "radio" && /^Arrow(Left|Right|Up|Down)$/.test(e.key)) {
        e.preventDefault();
        const items = [...t.parentElement!.querySelectorAll<HTMLElement>('[role="radio"]')];
        const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : -1;
        const next = items[(items.indexOf(t) + step + items.length) % items.length];
        next.click();
        next.focus();
      }
    },
    true,
  );

  function open() {
    if (!overlay.hidden) return;
    lastFocus = document.activeElement as HTMLElement | null;
    document.getElementById("tip")!.hidden = true;
    renderPanel();
    overlay.hidden = false;
    // Foco na própria folha: o Tab seguinte já cai na primeira seção, sem anel de foco ao abrir pelo mouse.
    sheet.focus();
    if (!info) {
      void window.creator.appInfo().then((i) => {
        info = i;
        if (current === "about" && !overlay.hidden) renderPanel();
      });
    }
  }
  function close() {
    if (overlay.hidden) return;
    overlay.hidden = true;
    lastFocus?.focus?.();
  }
  openFn = open;
  window.creator.onOpenSettings(open);
  window.creator.onProject((p) => {
    const changed = p.recent.length !== recent.length;
    recent = p.recent;
    if (changed && !overlay.hidden && current === "projects") renderPanel();
  });
  window.creator.onStatus((s) => {
    status = s;
    if (!overlay.hidden && current === "ai") renderPanel();
  });

  // O arquivo do app é a fonte da verdade (o localStorage é só pra começar sem esperar).
  void window.creator.getPrefs().then((file) => {
    const before = JSON.stringify(prefs);
    for (const k of Object.keys(defaults) as (keyof Prefs)[]) if (file[k] !== undefined) (prefs as unknown as Record<string, unknown>)[k] = file[k];
    if (JSON.stringify(prefs) !== before) {
      apply();
      h.setShading(prefs.shading);
      h.refresh();
      localStorage.setItem(STORE, JSON.stringify(prefs));
    }
  });

  apply();
  h.setShading(prefs.shading);

  // Pro teste da interface: lê o estado real dos objetos, não só as preferências.
  (window as unknown as { creatorSettings: unknown }).creatorSettings = {
    prefs,
    open,
    close,
    isOpen: () => !overlay.hidden,
    show: (id: string) => {
      current = id;
      renderPanel();
    },
    live: () => ({
      translationSnap: h.gizmo.translationSnap,
      rotationSnap: h.gizmo.rotationSnap,
      scaleSnap: h.gizmo.scaleSnap,
      gizmoSize: h.gizmo.size,
      fov: h.camera.fov,
      grid: h.grid.visible,
      accent: getComputedStyle(document.documentElement).getPropertyValue("--accent").trim(),
      outline: `#${h.outline.visibleEdgeColor.getHexString()}`,
    }),
  };
}
