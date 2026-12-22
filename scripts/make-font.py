# Converte uma fonte .ttf nos contornos usados pelo texto 3D (src/fonts/*.json).
# Uso: python3 scripts/make-font.py entrada.ttf saida.json "Nome da versão convertida"
import json, struct, sys

data = open(sys.argv[1], "rb").read()
u16 = lambda o: struct.unpack(">H", data[o:o + 2])[0]
i16 = lambda o: struct.unpack(">h", data[o:o + 2])[0]
u32 = lambda o: struct.unpack(">I", data[o:o + 4])[0]
tables = {data[12 + i * 16:16 + i * 16].decode(): u32(12 + i * 16 + 8) for i in range(u16(4))}
upm, long_loca = u16(tables["head"] + 18), i16(tables["head"] + 50)
n_metrics = u16(tables["hhea"] + 34)


def glyph_at(g):
    loca = tables["loca"]
    a, b = (u32(loca + g * 4), u32(loca + g * 4 + 4)) if long_loca else (u16(loca + g * 2) * 2, u16(loca + g * 2 + 2) * 2)
    return None if a == b else tables["glyf"] + a


def advance(g):
    return u16(tables["hmtx"] + min(g, n_metrics - 1) * 4)


def cmap():
    base, out = tables["cmap"], {}
    for i in range(u16(base + 2)):
        t = base + u32(base + 4 + i * 8 + 4)
        if u16(base + 4 + i * 8) != 3 or u16(t) != 4:
            continue
        seg = u16(t + 6) // 2
        for s in range(seg):
            end, start = u16(t + 14 + s * 2), u16(t + 16 + (seg + s) * 2)
            delta, ro = u16(t + 16 + (2 * seg + s) * 2), t + 16 + (3 * seg + s) * 2
            for c in range(start, end + 1):
                if c == 0xFFFF:
                    continue
                g = (c + delta) & 0xFFFF
                if u16(ro):
                    g = u16(ro + u16(ro) + (c - start) * 2)
                    g = (g + delta) & 0xFFFF if g else 0
                if g:
                    out[c] = g
    return out


def contours(g):
    o = glyph_at(g)
    if o is None:
        return []
    count, p = i16(o), o + 10
    if count < 0:
        out = []
        while True:
            flags, child = u16(p), u16(p + 2)
            p += 4
            if flags & 1:
                dx, dy = i16(p), i16(p + 2)
                p += 4
            else:
                dx, dy = struct.unpack("bb", data[p:p + 2])
                p += 2
            a, b, c, d = 1, 0, 0, 1
            f = lambda k: i16(k) / 16384
            if flags & 8:
                a = d = f(p)
                p += 2
            elif flags & 64:
                a, d = f(p), f(p + 2)
                p += 4
            elif flags & 128:
                a, b, c, d = f(p), f(p + 2), f(p + 4), f(p + 6)
                p += 8
            assert flags & 2, "acento preso por ponto não é suportado"
            out += [[(round(x * a + y * c + dx), round(x * b + y * d + dy), on) for x, y, on in k] for k in contours(child)]
            if not flags & 32:
                return out
    ends = [u16(p + i * 2) for i in range(count)]
    p += count * 2
    p += 2 + u16(p)
    n, flags = ends[-1] + 1, []
    while len(flags) < n:
        f = data[p]
        p += 1
        flags.append(f)
        if f & 8:
            flags += [f] * data[p]
            p += 1
    axes = []
    for short, same in ((2, 16), (4, 32)):
        v, list_ = 0, []
        for f in flags:
            if f & short:
                v += data[p] if f & same else -data[p]
                p += 1
            elif not f & same:
                v += i16(p)
                p += 2
            list_.append(v)
        axes.append(list_)
    pts = [(axes[0][i], axes[1][i], flags[i] & 1) for i in range(n)]
    return [pts[a:b + 1] for a, b in zip([0] + [e + 1 for e in ends], ends)]


def outline(g):
    out = []
    for c in contours(g):
        # Entre dois pontos de controle seguidos existe um ponto da curva no meio.
        full = []
        for i, q in enumerate(c):
            r = c[(i + 1) % len(c)]
            full.append(q)
            if not q[2] and not r[2]:
                full.append(((q[0] + r[0]) / 2, (q[1] + r[1]) / 2, 1))
        k = next(i for i, q in enumerate(full) if q[2])
        full = full[k:] + full[:k] + [full[k]]
        cmd, i = ["m", full[0][0], full[0][1]], 1
        while i < len(full):
            if full[i][2]:
                cmd += ["l", full[i][0], full[i][1]]
                i += 1
            else:
                cmd += ["q", full[i][0], full[i][1], full[i + 1][0], full[i + 1][1]]
                i += 2
        out.append(" ".join(f"{v:g}" if isinstance(v, (int, float)) else v for v in cmd))
    return " ".join(out)


chars = [*range(0x20, 0x7F), *range(0xA0, 0x180), *map(ord, "–—‘’“”„•…‹›€™←↑→↓≈≠≤≥∞√♀♂♥♦♣♠")]
have = cmap()
glyphs = {chr(c): [advance(have[c]), outline(have[c])] for c in chars if c in have}
print(len(glyphs), "sinais; sem desenho:", "".join(chr(c) for c in chars if c not in have))
json.dump({"name": sys.argv[3], "from": "Liberation Sans 2 (SIL Open Font License 1.1), contornos convertidos", "unit": upm, "glyphs": glyphs}, open(sys.argv[2], "w"), ensure_ascii=False, separators=(",", ":"))
