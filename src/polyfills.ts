// O exportador do three.js foi feito pro navegador e usa FileReader, que o Node não tem.
class NodeFileReader {
  result: ArrayBuffer | string | null = null;
  onloadend: (() => void) | null = null;

  readAsArrayBuffer(blob: Blob) {
    blob.arrayBuffer().then((buf) => {
      this.result = buf;
      this.onloadend?.();
    });
  }

  readAsDataURL(blob: Blob) {
    blob.arrayBuffer().then((buf) => {
      const type = blob.type || "application/octet-stream";
      this.result = `data:${type};base64,${Buffer.from(buf).toString("base64")}`;
      this.onloadend?.();
    });
  }
}

if (typeof globalThis.FileReader === "undefined") {
  (globalThis as any).FileReader = NodeFileReader;
}
