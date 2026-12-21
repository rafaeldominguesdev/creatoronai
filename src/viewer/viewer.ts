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
      onExport(fn: (req: { id: number; scene: unknown }) => void): void;
      exported(id: number, result: ArrayBuffer | { error: string }): void;
      invoke(tool: string, args: Record<string, unknown>): Promise<ToolResult>;
      setSelection(name: string | null): void;
      exportDialog(): Promise<ToolResult | null>;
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
