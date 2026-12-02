// Minimal, dependency-free TrueType builder for hand-drawn outlined strokes.
const FontMaker = (() => {
    const UNITS = 1000;
    const ADVANCE = 1000;
    const ASCENT = 880;
    const DESCENT = -120;
    const round = Math.round;
    const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
    function simplifiedPoints(points, tolerance = 1.35) {
        if (points.length < 3)
            return points.map(p => ({ x: p.x, y: p.y }));
        const first = points[0], last = points[points.length - 1];
        let max = 0, idx = -1;
        const dx = last.x - first.x, dy = last.y - first.y, denom = dx * dx + dy * dy;
        for (let i = 1; i < points.length - 1; i++) {
            const p = points[i];
            let dist;
            if (!denom)
                dist = Math.hypot(p.x - first.x, p.y - first.y);
            else {
                const t = clamp(((p.x - first.x) * dx + (p.y - first.y) * dy) / denom, 0, 1);
                dist = Math.hypot(p.x - first.x - t * dx, p.y - first.y - t * dy);
            }
            if (dist > max) {
                max = dist;
                idx = i;
            }
        }
        if (max > tolerance && idx >= 0) {
            const l = simplifiedPoints(points.slice(0, idx + 1), tolerance);
            const r = simplifiedPoints(points.slice(idx), tolerance);
            return l.slice(0, -1).concat(r);
        }
        return [first, last].map(p => ({ x: p.x, y: p.y }));
    }
    function outlineStroke(stroke) {
        const raw = (stroke.points || []).filter(p => Number.isFinite(p.x) && Number.isFinite(p.y));
        if (!raw.length)
            return [];
        const radius = clamp(stroke.size || 18, 3, 75) / 2;
        // RDP prevents huge fonts while preserving characteristic pen movements.
        let ps = simplifiedPoints(raw, 1.6);
        ps = ps.filter((p, i) => i === 0 || Math.hypot(p.x - ps[i - 1].x, p.y - ps[i - 1].y) > 0.05);
        if (ps.length === 1 || Math.hypot(ps[0].x - ps.at(-1).x, ps[0].y - ps.at(-1).y) < 0.05 && ps.length === 2) {
            const p = ps[0], circle = [];
            for (let i = 0; i < 20; i++) {
                const a = -2 * Math.PI * i / 20;
                circle.push({ x: p.x + radius * Math.cos(a), y: p.y + radius * Math.sin(a) });
            }
            return circle;
        }
        const dirs = [];
        for (let i = 0; i < ps.length - 1; i++) {
            const dx = ps[i + 1].x - ps[i].x, dy = ps[i + 1].y - ps[i].y;
            const len = Math.hypot(dx, dy) || 1;
            dirs.push({ x: dx / len, y: dy / len });
        }
        const left = [], right = [];
        for (let i = 0; i < ps.length; i++) {
            const d1 = dirs[Math.max(0, i - 1)] || { x: 1, y: 0 };
            const d2 = dirs[Math.min(dirs.length - 1, i)] || d1;
            let nx1 = -d1.y, ny1 = d1.x, nx2 = -d2.y, ny2 = d2.x;
            let ax = nx1 + nx2, ay = ny1 + ny2;
            let length = Math.hypot(ax, ay);
            if (length < 0.15) {
                ax = nx2;
                ay = ny2;
                length = 1;
            }
            ax /= length;
            ay /= length;
            const scale = clamp(1 / (ax * nx2 + ay * ny2 || 1), 1, 1.75);
            left.push({ x: ps[i].x + ax * radius * scale, y: ps[i].y + ay * radius * scale });
            right.push({ x: ps[i].x - ax * radius * scale, y: ps[i].y - ay * radius * scale });
        }
        const a0 = Math.atan2(dirs[0].y, dirs[0].x), a1 = Math.atan2(dirs.at(-1).y, dirs.at(-1).x);
        const arc = (center, start, end, count) => {
            const out = [];
            for (let i = 1; i < count; i++) {
                const a = start + (end - start) * i / count;
                out.push({ x: center.x + radius * Math.cos(a), y: center.y + radius * Math.sin(a) });
            }
            return out;
        };
        const vertices = [
            ...left,
            ...arc(ps.at(-1), a1 + Math.PI / 2, a1 - Math.PI / 2, 10),
            ...right.reverse(),
            ...arc(ps[0], a0 - Math.PI / 2, a0 - 3 * Math.PI / 2, 10)
        ];
        return vertices;
    }
    function toGlyph(char, strokes) {
        const contours = [];
        for (const stroke of strokes || []) {
            let poly = outlineStroke(stroke);
            if (poly.length < 3)
                continue;
            let p = poly.map(pt => ({ x: clamp(round(80 + pt.x * 1.4), -16383, 16383), y: clamp(round(880 - pt.y * 1.4), -16383, 16383) }));
            // TrueType outer contours use clockwise winding in Y-up coordinates.
            let area = 0;
            for (let i = 0; i < p.length; i++) {
                const a = p[i], b = p[(i + 1) % p.length];
                area += a.x * b.y - b.x * a.y;
            }
            if (area > 0)
                p.reverse();
            if (p.length > 1024) {
                const factor = Math.ceil(p.length / 1024);
                p = p.filter((_, i) => i % factor === 0);
            }
            contours.push(p);
        }
        return { char, contours };
    }
    function u8(v) {
        return v & 255;
    }
    class Writer {
        constructor() {
            this.a = [];
        }
        u8(v) {
            this.a.push(u8(v));
            return this;
        }
        u16(v) {
            this.u8(v >>> 8).u8(v);
            return this;
        }
        i16(v) {
            return this.u16(v);
        }
        u32(v) {
            this.u16(v >>> 16).u16(v);
            return this;
        }
        i32(v) {
            return this.u32(v);
        }
        ascii(s) {
            for (const c of s)
                this.u8(c.charCodeAt(0));
            return this;
        }
        bytes(b) {
            for (const v of b)
                this.a.push(v);
            return this;
        }
        zero(n) {
            for (let i = 0; i < n; i++)
                this.a.push(0);
            return this;
        }
        pad4() {
            while (this.a.length % 4)
                this.u8(0);
            return this;
        }
        atU16(pos, v) {
            this.a[pos] = (v >>> 8) & 255;
            this.a[pos + 1] = v & 255;
        }
        atU32(pos, v) {
            this.atU16(pos, v >>> 16);
            this.atU16(pos + 2, v);
        }
        get length() {
            return this.a.length;
        }
        result() {
            return Uint8Array.from(this.a);
        }
    }
    const sig = s => s;
    function sum32(bytes) {
        let s = 0;
        for (let i = 0; i < bytes.length; i += 4) {
            s = (s + ((((bytes[i] || 0) << 24) | ((bytes[i + 1] || 0) << 16) | ((bytes[i + 2] || 0) << 8) | (bytes[i + 3] || 0)) >>> 0)) >>> 0;
        }
        return s >>> 0;
    }
    function bounds(points) {
        if (!points.length)
            return { xMin: 0, yMin: 0, xMax: 0, yMax: 0 };
        const xs = points.map(p => p.x), ys = points.map(p => p.y);
        return { xMin: Math.min(...xs), yMin: Math.min(...ys), xMax: Math.max(...xs), yMax: Math.max(...ys) };
    }
    function glf(g) {
        const c = g.contours.filter(x => x.length >= 3);
        const all = c.flat(), b = bounds(all), w = new Writer();
        w.i16(c.length).i16(b.xMin).i16(b.yMin).i16(b.xMax).i16(b.yMax);
        if (c.length) {
            let n = 0;
            for (const cont of c) {
                n += cont.length;
                w.u16(n - 1);
            }
            w.u16(0); // instruction length
            for (const point of all)
                w.u8(1); // all on-curve, full 16-bit coords
            let x = 0, y = 0;
            for (const p of all) {
                w.i16(p.x - x);
                x = p.x;
            }
            for (const p of all) {
                w.i16(p.y - y);
                y = p.y;
            }
        }
        w.pad4();
        return { bytes: w.result(), bounds: b, points: all.length, contours: c.length };
    }
    function buildCmap(mapping) {
        // mapping is sorted [unicode, glyphIndex]; supports BMP and full Unicode.
        const bmp = mapping.filter(([cp]) => cp < 0xFFFF);
        const n = bmp.length + 1, f4 = new Writer();
        f4.u16(4).u16(16 + 8 * n).u16(0).u16(n * 2);
        const power = 2 ** Math.floor(Math.log2(n));
        f4.u16(power * 2).u16(Math.log2(power)).u16(n * 2 - power * 2);
        for (const [cp] of bmp)
            f4.u16(cp);
        f4.u16(0xFFFF).u16(0);
        for (const [cp] of bmp)
            f4.u16(cp);
        f4.u16(0xFFFF);
        for (const [cp, gid] of bmp)
            f4.u16((gid - cp) & 0xFFFF);
        f4.u16(1);
        for (let i = 0; i < n; i++)
            f4.u16(0);
        const f12 = new Writer();
        f12.u16(12).u16(0).u32(16 + 12 * mapping.length).u32(0).u32(mapping.length);
        for (const [cp, gid] of mapping)
            f12.u32(cp).u32(cp).u32(gid);
        const cmap = new Writer();
        cmap.u16(0).u16(2).u16(3).u16(1).u32(20).u16(3).u16(10).u32(20 + f4.length);
        cmap.bytes(f4.result()).bytes(f12.result());
        return cmap.result();
    }
    function makeName(name) {
        const family = (name || '慢慢造字').trim().slice(0, 40) || '慢慢造字';
        let hash = 2166136261;
        for (const c of family) {
            hash ^= c.codePointAt(0);
            hash = Math.imul(hash, 16777619);
        }
        const ps = 'ManManHand-' + (hash >>> 0).toString(16).toUpperCase();
        const strings = [
            [0, 'Copyright (c) ' + new Date().getFullYear()],
            [1, family],
            [2, 'Regular'],
            [3, ps + ';Version 1.0'],
            [4, family + ' Regular'],
            [5, 'Version 1.000'],
            [6, ps]
        ];
        const w = new Writer(), storage = new Writer();
        w.u16(0).u16(strings.length).u16(6 + strings.length * 12);
        for (const [id, str] of strings) {
            const enc = new Writer();
            for (let i = 0; i < str.length; i++)
                enc.u16(str.charCodeAt(i));
            w.u16(3).u16(1).u16(1033).u16(id).u16(enc.length).u16(storage.length);
            storage.bytes(enc.result());
        }
        return w.bytes(storage.result()).result();
    }
    function buildTTF(charEntries, fontName) {
        const entries = [...charEntries].filter(e => e && e.char && e.strokes && e.strokes.length);
        const sorted = entries.map(e => ({ ...e, code: e.char.codePointAt(0) })).filter(e => e.code > 0 && e.code <= 0x10FFFF && e.code !== 0xFFFF).sort((a, b) => a.code - b.code);
        const seen = new Set(), glyphs = [];
        for (const e of sorted) {
            if (seen.has(e.code))
                continue;
            seen.add(e.code);
            glyphs.push(toGlyph(e.char, e.strokes));
        }
        if (!glyphs.length)
            throw new Error('請先儲存至少一個手寫字。');
        if (glyphs.length > 8000)
            throw new Error('目前每套字型最多支援 8000 字。');
        const gl = [{ char: '', contours: [] }, ...glyphs].map(glf);
        const glyf = new Writer(), loca = new Writer(), hmtx = new Writer();
        let allBounds = { xMin: 32767, yMin: 32767, xMax: -32768, yMax: -32768 };
        let maxPoints = 0, maxContours = 0;
        for (const g of gl) {
            loca.u32(glyf.length);
            glyf.bytes(g.bytes);
            hmtx.u16(ADVANCE).i16(g.bounds.xMin);
            if (g.points) {
                allBounds.xMin = Math.min(allBounds.xMin, g.bounds.xMin);
                allBounds.yMin = Math.min(allBounds.yMin, g.bounds.yMin);
                allBounds.xMax = Math.max(allBounds.xMax, g.bounds.xMax);
                allBounds.yMax = Math.max(allBounds.yMax, g.bounds.yMax);
            }
            maxPoints = Math.max(maxPoints, g.points);
            maxContours = Math.max(maxContours, g.contours);
        }
        loca.u32(glyf.length);
        if (allBounds.xMin === 32767)
            allBounds = { xMin: 0, yMin: 0, xMax: 0, yMax: 0 };
        const head = new Writer();
        head.u32(0x00010000).u32(0x00010000).u32(0).u32(0x5F0F3CF5).u16(3).u16(UNITS);
        const macTime = Math.floor(Date.now() / 1000) + 2082844800;
        head.u32(0).u32(macTime).u32(0).u32(macTime);
        head.i16(allBounds.xMin).i16(allBounds.yMin).i16(allBounds.xMax).i16(allBounds.yMax);
        head.u16(0).u16(8).i16(2).i16(1).i16(0);
        const hhea = new Writer();
        hhea.u32(0x00010000).i16(ASCENT).i16(DESCENT).i16(0).u16(ADVANCE);
        hhea.i16(Math.min(0, ...gl.map(g => g.bounds.xMin))).i16(Math.min(0, ...gl.map(g => ADVANCE - g.bounds.xMax))).i16(allBounds.xMax);
        hhea.i16(1).i16(0).i16(0).zero(8).i16(0).u16(gl.length);
        const maxp = new Writer();
        maxp.u32(0x00010000).u16(gl.length).u16(maxPoints).u16(maxContours).u16(0).u16(0);
        maxp.u16(1).zero(16); // 8 remaining 16-bit maxp fields
        const os = new Writer(), cps = sorted.map(e => e.code);
        const bmp = cps.filter(c => c <= 0xFFFF);
        os.u16(4).i16(1000).u16(400).u16(5).u16(0);
        os.i16(650).i16(600).i16(0).i16(75).i16(650).i16(600).i16(0).i16(300);
        os.i16(50).i16(200).i16(0).zero(10); // strikeout, family class and panose
        os.zero(16).ascii('MMHW').u16(0x0040);
        os.u16(bmp.length ? Math.min(...bmp) : 0xFFFF).u16(bmp.length ? Math.max(...bmp) : 0xFFFF);
        os.i16(ASCENT).i16(DESCENT).i16(0).u16(880).u16(120);
        os.zero(8).i16(500).i16(700).u16(0).u16(32).u16(2);
        const post = new Writer();
        post.u32(0x00030000).u32(0).i16(-75).i16(50).u32(0).zero(16);
        const mapping = sorted.map((g, i) => [g.code, i + 1]);
        const tables = new Map([
            ['OS/2', os.result()],
            ['cmap', buildCmap(mapping)],
            ['glyf', glyf.result()],
            ['head', head.result()],
            ['hhea', hhea.result()],
            ['hmtx', hmtx.result()],
            ['loca', loca.result()],
            ['maxp', maxp.result()],
            ['name', makeName(fontName)],
            ['post', post.result()]
        ]);
        const tags = [...tables.keys()].sort();
        const n = tables.size, power = 2 ** Math.floor(Math.log2(n));
        const out = new Writer();
        out.u32(0x00010000).u16(n).u16(16 * power).u16(Math.log2(power)).u16(16 * n - 16 * power);
        let offset = 12 + 16 * n, headAt = -1;
        for (const tag of tags) {
            const data = tables.get(tag);
            out.ascii(tag).u32(sum32(data)).u32(offset).u32(data.length);
            if (tag === 'head')
                headAt = offset;
            offset += Math.ceil(data.length / 4) * 4;
        }
        for (const tag of tags)
            out.bytes(tables.get(tag)).pad4();
        out.atU32(headAt + 8, (0xB1B0AFBA - sum32(out.result())) >>> 0);
        return out.result();
    }
    return { outlineStroke, toGlyph, buildTTF };
})();
