import { startEditor } from "./editor.js";
import { startRenderMode } from "./render-mode.js";
import type { Exported, Format } from "../formats.js";

export interface ToolResult {
  content: { type: string; text?: string }[];
  isError?: boolean;
}

export interface Activity {
  source: "ia" | "voce";
  agent?: string;
  tool: string;
  summary: string;
  ok: boolean;
  at: number;
}

declare global {
  interface Window {
    creator: {
      onScene(fn: (s: { data: unknown; history: { undo: string | null; redo: string | null }; selection: string | null }) => void): void;
      onRender(fn: (job: any) => void): void;
      onActivity(fn: (a: Activity) => void): void;
      onStatus(fn: (s: { standalone: boolean; client: string | null; connectCmd: string }) => void): void;
      onSelect(fn: (name: string | null) => void): void;
      rendered(id: number, result: string[] | { error: string }): void;
      onExport(fn: (req: { id: number; scene: unknown; light?: boolean; format: Format; base: string; sizeMm?: number; textures?: "png" | "webp"; textureSize?: number }) => void): void;
      exported(id: number, result: Exported | { error: string }): void;
      onConvert(fn: (req: { id: number; kind: string; bytes: Uint8Array<ArrayBuffer> }) => void): void;
      converted(id: number, result: { glb: Uint8Array; notes: string[] } | { error: string }): void;
      invoke(tool: string, args: Record<string, unknown>): Promise<ToolResult>;
      onSelectAll(fn: () => void): void;
      setSelection(name: string | null): void;
      exportDialog(opts?: ExportChoice): Promise<ToolResult | null>;
      onExportAs(fn: (format: Format) => void): void;
      onWork(fn: (job: { id: number; kind: string; data: any }) => void): void;
      worked(id: number, result: unknown): void;
      chooseModel(): Promise<string | null>;
      chooseImage(): Promise<string | null>;
      filePath(file: File): string;
      onImport(fn: () => void): void;
      onProject(fn: (s: ProjectInfo) => void): void;
      project(cmd: string, arg?: string): Promise<ToolResult | null>;
      getPrefs(): Promise<Record<string, unknown>>;
      setPrefs(prefs: Record<string, unknown>): Promise<Record<string, unknown>>;
      chooseFolder(current: string): Promise<string | null>;
      appInfo(): Promise<{ version: string; electron: string; chrome: string; node: string; tools: number; userData: string }>;
      clearRecent(): Promise<void>;
      openCopies(): Promise<void>;
      openRepo(): Promise<void>;
      onOpenSettings(fn: () => void): void;
      setZoom(factor: number): void;
    };
  }
}

const mode = new URLSearchParams(location.search).get("mode") ?? "viewer";
if (mode === "render") {
  document.body.classList.add("render-mode");
  startRenderMode();
} else {
  startEditor();
}

export interface ExportChoice {
  format?: Format;
  light?: boolean;
  // Só estes objetos; e um arquivo pra cada um, numa pasta.
  names?: string[];
  each?: boolean;
  textures?: "png" | "webp";
  texture_size?: number;
}

export interface ProjectInfo {
  path: string | null;
  name: string;
  dirty: boolean;
  savedAt: number | null;
  recent: string[];
  recovery: { pieces: number; savedAt: string; project: string | null } | null;
}
