import { startEditor } from "./editor.js";
import { startRenderMode } from "./render-mode.js";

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
      onExport(fn: (req: { id: number; scene: unknown; light?: boolean }) => void): void;
      exported(id: number, result: ArrayBuffer | { error: string }): void;
      invoke(tool: string, args: Record<string, unknown>): Promise<ToolResult>;
      onSelectAll(fn: () => void): void;
      setSelection(name: string | null): void;
      exportDialog(light?: boolean): Promise<ToolResult | null>;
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

export interface ProjectInfo {
  path: string | null;
  name: string;
  dirty: boolean;
  savedAt: number | null;
  recent: string[];
  recovery: { pieces: number; savedAt: string; project: string | null } | null;
}
