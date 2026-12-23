// Tipo e tamanho lidos dos próprios bytes: o que o arquivo diz de si mesmo não é confiável.
export function sniff(b: Uint8Array): { mime: string; width: number; height: number } | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const text = (at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));
  if (b.length > 24 && v.getUint32(0) === 0x89504e47 && text(12, 4) === "IHDR") return { mime: "image/png", width: v.getUint32(16), height: v.getUint32(20) };
  if (b.length > 30 && text(0, 4) === "RIFF" && text(8, 4) === "WEBP") {
    const kind = text(12, 4);
    if (kind === "VP8X") return { mime: "image/webp", width: 1 + (v.getUint32(24, true) & 0xffffff), height: 1 + (v.getUint16(27, true) | (b[29] << 16)) };
    if (kind === "VP8L") {
      const bits = v.getUint32(21, true);
      return { mime: "image/webp", width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff) };
    }
    return { mime: "image/webp", width: v.getUint16(26, true) & 0x3fff, height: v.getUint16(28, true) & 0x3fff };
  }
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i + 9 < b.length; ) {
      if (b[i] !== 0xff) return null;
      const m = b[i + 1];
      if (m === 0xff) {
        i++;
        continue;
      }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { mime: "image/jpeg", width: v.getUint16(i + 7), height: v.getUint16(i + 5) };
      i += 2 + v.getUint16(i + 2);
    }
  }
  return null;
}
