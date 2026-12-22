import { crc32, deflateSync, inflateSync } from "node:zlib";

// PNG com transparência desenhado por uma função de (u, v), com v de cima pra baixo.
export function png(width: number, height: number, at: (u: number, v: number) => number[]): Buffer {
  const rows = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) rows.set(at((x + 0.5) / width, (y + 0.5) / height).map((n) => Math.min(255, Math.max(0, Math.round(n)))), y * (width * 4 + 1) + 1 + x * 4);
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const [len, crc] = [Buffer.alloc(4), Buffer.alloc(4)];
    len.writeUInt32BE(data.length);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

// Lê de volta um PNG de 8 bits: 4 números por ponto.
export function unpng(file: Uint8Array): { width: number; height: number; data: Uint8Array } {
  const b = Buffer.from(file.buffer, file.byteOffset, file.length);
  const [width, height, kind] = [b.readUInt32BE(16), b.readUInt32BE(20), b[25]];
  const parts: Buffer[] = [];
  for (let at = 8; at + 12 <= b.length; at += b.readUInt32BE(at) + 12) if (b.toString("latin1", at + 4, at + 8) === "IDAT") parts.push(b.subarray(at + 8, at + 8 + b.readUInt32BE(at)));
  const raw = inflateSync(Buffer.concat(parts));
  const n = kind === 6 ? 4 : 3;
  const line = width * n;
  const px = new Uint8Array(line * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (line + 1)];
    for (let x = 0; x < line; x++) {
      const [a, up, c] = [x >= n ? px[y * line + x - n] : 0, y ? px[(y - 1) * line + x] : 0, x >= n && y ? px[(y - 1) * line + x - n] : 0];
      const p = a + up - c;
      const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - up), Math.abs(p - c)];
      const guess = [0, a, up, (a + up) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? up : c][filter];
      px[y * line + x] = raw[y * (line + 1) + 1 + x] + guess;
    }
  }
  const data = new Uint8Array(width * height * 4).fill(255);
  for (let i = 0; i < width * height; i++) for (let k = 0; k < n; k++) data[i * 4 + k] = px[i * n + k];
  return { width, height, data };
}
