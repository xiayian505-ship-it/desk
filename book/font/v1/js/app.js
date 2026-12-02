(() => {
    'use strict';
    const $ = id => document.getElementById(id);
    const els = {
        canvas: $('drawCanvas'),
        char: $('charInput'),
        font: $('fontName'),
        charLabel: $('editingChar'),
        saveStatus: $('saveStatus'),
        brush: $('brush'),
        brushLabel: $('brushLabel'),
        undo: $('undoBtn'),
        clear: $('clearBtn'),
        save: $('saveBtn'),
        del: $('deleteBtn'),
        count: $('glyphCount'),
        gallery: $('gallery'),
        previewInput: $('previewInput'),
        preview: $('previewPane'),
        export: $('exportBtn'),
        backup: $('backupBtn'),
        restore: $('restoreBtn'),
        file: $('restoreFile'),
        pngText: $('pngTextInput'),
        pngSingle: $('pngSingleBtn'),
        pngLine: $('pngLineBtn'),
        pngBatch: $('pngBatchBtn'),
        pngZip: $('pngZipBtn'),
        toast: $('toast')
    };
    const ctx = els.canvas.getContext('2d');
    const STORE_NAME = 'slowly-book-font-v1';
    let database = null, storageMode = 'memory';
    let currentChar = '慢', strokes = [], drawing = null, isDirty = false;
    let glyphs = new Map(), previewFace = null, previewVersion = 0;
    let toastTimer;
    function toast(msg) {
        els.toast.textContent = msg;
        els.toast.classList.add('visible');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => els.toast.classList.remove('visible'), 3400);
    }
    function cleanChar(value) {
        return Array.from((value || '').normalize('NFC').trim())[0] || '';
    }
    function cloneStrokes(st) {
        return JSON.parse(JSON.stringify(st));
    }
    function fontName() {
        return els.font.value.trim() || '慢慢造字';
    }
    function normalizeStroke(s) {
        const size = Math.max(8, Math.min(40, Number(s?.size) || 22));
        const points = Array.isArray(s?.points) ? s.points.slice(0, 1800).map(p => ({ x: Number(p?.x), y: Number(p?.y) })).filter(p => Number.isFinite(p.x) && Number.isFinite(p.y)).map(p => ({ x: Math.max(0, Math.min(600, p.x)), y: Math.max(0, Math.min(600, p.y)) })) : [];
        return points.length ? { size, points } : null;
    }
    function validGlyph(record) {
        if (!record || typeof record.char !== 'string' || cleanChar(record.char) !== record.char || !Array.isArray(record.strokes))
            return null;
        const strokes = record.strokes.slice(0, 500).map(normalizeStroke).filter(Boolean);
        if (!strokes.length)
            return null;
        return { char: record.char, strokes, updated: record.updated || Date.now() };
    }
    function openDB() {
        return new Promise((resolve, reject) => {
            if (!('indexedDB' in window))
                return reject(new Error('IndexedDB 不可用'));
            const req = indexedDB.open(STORE_NAME, 1);
            req.onupgradeneeded = () => {
                if (!req.result.objectStoreNames.contains('glyphs'))
                    req.result.createObjectStore('glyphs', { keyPath: 'char' });
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error || new Error('字庫開啟失敗'));
        });
    }
    function dbGetAll() {
        return new Promise((resolve, reject) => {
            const t = database.transaction('glyphs', 'readonly'), r = t.objectStore('glyphs').getAll();
            r.onsuccess = () => resolve(r.result);
            r.onerror = () => reject(r.error);
        });
    }
    function dbSave(glyph) {
        return new Promise((resolve, reject) => {
            if (storageMode === 'localStorage') {
                try {
                    const m = new Map(glyphs);
                    m.set(glyph.char, glyph);
                    localStorage.setItem('slowly-book-font-v1-glyphs', JSON.stringify([...m.values()]));
                    resolve();
                }
                catch (e) {
                    reject(e);
                }
                return;
            }
            if (!database)
                return resolve();
            const t = database.transaction('glyphs', 'readwrite');
            t.objectStore('glyphs').put(glyph);
            t.oncomplete = () => resolve();
            t.onerror = () => reject(t.error);
        });
    }
    function dbDelete(char) {
        return new Promise((resolve, reject) => {
            if (storageMode === 'localStorage') {
                try {
                    const m = new Map(glyphs);
                    m.delete(char);
                    localStorage.setItem('slowly-book-font-v1-glyphs', JSON.stringify([...m.values()]));
                    resolve();
                }
                catch (e) {
                    reject(e);
                }
                return;
            }
            if (!database)
                return resolve();
            const t = database.transaction('glyphs', 'readwrite');
            t.objectStore('glyphs').delete(char);
            t.oncomplete = () => resolve();
            t.onerror = () => reject(t.error);
        });
    }
    function grid() {
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, 600, 600);
        ctx.save();
        ctx.lineWidth = 1.1;
        ctx.strokeStyle = '#e9e3da';
        ctx.setLineDash([8, 11]);
        ctx.beginPath();
        ctx.moveTo(300, 0);
        ctx.lineTo(300, 600);
        ctx.moveTo(0, 300);
        ctx.lineTo(600, 300);
        ctx.stroke();
        ctx.strokeStyle = '#f0ece5';
        ctx.setLineDash([6, 14]);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(600, 600);
        ctx.moveTo(600, 0);
        ctx.lineTo(0, 600);
        ctx.stroke();
        ctx.restore();
        ctx.strokeStyle = '#e3e0d8';
        ctx.lineWidth = 2;
        ctx.strokeRect(1, 1, 598, 598);
    }
    function paintStroke(st) {
        if (!st || !st.points.length)
            return;
        const p = st.points;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = '#283137';
        ctx.fillStyle = '#283137';
        ctx.lineWidth = st.size;
        if (p.length === 1) {
            ctx.beginPath();
            ctx.arc(p[0].x, p[0].y, st.size / 2, 0, Math.PI * 2);
            ctx.fill();
            return;
        }
        ctx.beginPath();
        ctx.moveTo(p[0].x, p[0].y);
        for (let i = 1; i < p.length; i++)
            ctx.lineTo(p[i].x, p[i].y);
        ctx.stroke();
    }
    function render() {
        if (!ctx)
            return;
        const scale = els.canvas.width / 600;
        ctx.setTransform(scale, 0, 0, scale, 0, 0);
        grid();
        for (const s of strokes)
            paintStroke(s);
        if (drawing)
            paintStroke(drawing);
        updateButtons();
    }
    function resize() {
        const w = els.canvas.getBoundingClientRect().width;
        if (!w)
            return;
        const ratio = Math.min(2, window.devicePixelRatio || 1);
        const dim = Math.round(w * ratio);
        if (els.canvas.width !== dim || els.canvas.height !== dim) {
            els.canvas.width = dim;
            els.canvas.height = dim;
        }
        render();
    }
    function updateButtons() {
        const currentHasGlyph = !!getLiveOrSavedGlyph(currentChar, true);
        const hasText = charsFromText(els.pngText?.value || '').length > 0;
        els.undo.disabled = !strokes.length;
        els.clear.disabled = !strokes.length;
        els.save.disabled = !strokes.length;
        els.del.disabled = !glyphs.has(currentChar);
        els.export.disabled = !glyphs.size;
        els.backup.disabled = !glyphs.size;
        if (els.pngSingle)
            els.pngSingle.disabled = !currentHasGlyph;
        if (els.pngLine)
            els.pngLine.disabled = !hasText;
        if (els.pngBatch)
            els.pngBatch.disabled = !hasText;
        if (els.pngZip)
            els.pngZip.disabled = !hasText;
        els.saveStatus.textContent = isDirty ? '尚未儲存修改' : glyphs.has(currentChar) ? (storageMode === 'memory' ? '僅暫存在記憶體' : '這個字已儲存') : '尚未儲存';
        els.saveStatus.classList.toggle('warn', isDirty);
    }
    function getPoint(e) {
        const r = els.canvas.getBoundingClientRect();
        return {
            x: Math.round(Math.max(0, Math.min(600, (e.clientX - r.left) / r.width * 600)) * 10) / 10,
            y: Math.round(Math.max(0, Math.min(600, (e.clientY - r.top) / r.height * 600)) * 10) / 10
        };
    }
    function pointerStart(e) {
        if (drawing || (e.pointerType === 'mouse' && e.button !== 0))
            return;
        e.preventDefault();
        els.canvas.setPointerCapture(e.pointerId);
        drawing = { points: [getPoint(e)], size: Number(els.brush.value) };
        render();
    }
    function pointerMove(e) {
        if (!drawing)
            return;
        e.preventDefault();
        const list = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [e];
        for (const ev of list) {
            const p = getPoint(ev), last = drawing.points.at(-1);
            if (Math.hypot(p.x - last.x, p.y - last.y) > 1.1 && drawing.points.length < 1800)
                drawing.points.push(p);
        }
        render();
    }
    function pointerEnd(e) {
        if (!drawing)
            return;
        e.preventDefault();
        const p = getPoint(e), last = drawing.points.at(-1);
        if (Math.hypot(p.x - last.x, p.y - last.y) > 1.1 && drawing.points.length < 1800)
            drawing.points.push(p);
        strokes.push(drawing);
        drawing = null;
        isDirty = true;
        render();
        try {
            els.canvas.releasePointerCapture(e.pointerId);
        }
        catch {
        }
    }
    async function switchChar(char) {
        if (!char) {
            els.char.value = currentChar;
            toast('請先輸入一個字。');
            return;
        }
        if (char === currentChar) {
            els.char.value = currentChar;
            return;
        }
        if (isDirty && !confirm(`「${currentChar}」有尚未儲存的筆畫，確定要切換嗎？`)) {
            els.char.value = currentChar;
            return;
        }
        currentChar = char;
        els.char.value = char;
        els.charLabel.textContent = char;
        strokes = glyphs.has(char) ? cloneStrokes(glyphs.get(char).strokes) : [];
        isDirty = false;
        render();
    }
    async function save() {
        if (drawing)
            return;
        if (!strokes.length) {
            toast('請先在田字格裡寫字。');
            return;
        }
        const item = { char: currentChar, strokes: cloneStrokes(strokes), updated: Date.now() };
        try {
            await dbSave(item);
        }
        catch (e) {
            toast('瀏覽器儲存失敗，建議先備份字庫。');
            console.error(e);
            return;
        }
        glyphs.set(item.char, item);
        if (currentChar === item.char && JSON.stringify(strokes) === JSON.stringify(item.strokes)) {
            isDirty = false;
        }
        renderGallery();
        render();
        toast(storageMode === 'memory' ? `「${currentChar}」僅暫存在記憶體，請備份字庫。` : `已儲存「${currentChar}」！`);
        await refreshPreview();
    }
    async function remove() {
        if (!glyphs.has(currentChar))
            return;
        if (!confirm(`確定要從字庫刪除「${currentChar}」嗎？此操作無法復原。`))
            return;
        try {
            await dbDelete(currentChar);
        }
        catch (e) {
            toast('刪除失敗，請稍後再試。');
            console.error(e);
            return;
        }
        glyphs.delete(currentChar);
        strokes = [];
        isDirty = false;
        renderGallery();
        render();
        await refreshPreview();
        toast(`已刪除「${currentChar}」。`);
    }
    function thumbnail(g) {
        const NS = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(NS, 'svg');
        svg.setAttribute('viewBox', '0 0 600 600');
        svg.setAttribute('aria-hidden', 'true');
        for (const s of g.strokes) {
            if (s.points.length === 1) {
                const c = document.createElementNS(NS, 'circle');
                c.setAttribute('cx', s.points[0].x);
                c.setAttribute('cy', s.points[0].y);
                c.setAttribute('r', s.size / 2);
                c.setAttribute('fill', '#283137');
                svg.append(c);
            }
            else {
                const path = document.createElementNS(NS, 'polyline');
                path.setAttribute('points', s.points.map(p => `${p.x},${p.y}`).join(' '));
                path.setAttribute('fill', 'none');
                path.setAttribute('stroke', '#283137');
                path.setAttribute('stroke-width', s.size);
                path.setAttribute('stroke-linecap', 'round');
                path.setAttribute('stroke-linejoin', 'round');
                svg.append(path);
            }
        }
        return svg;
    }
    function renderGallery() {
        els.gallery.replaceChildren();
        els.count.textContent = `${glyphs.size} 個字`;
        if (glyphs.size) {
            [...glyphs.values()].sort((a, b) => a.char.codePointAt(0) - b.char.codePointAt(0)).forEach(g => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'glyph-btn';
                btn.title = `編輯「${g.char}」`;
                if (g.char === currentChar)
                    btn.classList.add('selected');
                btn.append(thumbnail(g));
                const tag = document.createElement('span');
                tag.className = 'tag';
                tag.textContent = g.char;
                btn.append(tag);
                btn.addEventListener('click', () => switchChar(g.char).then(renderGallery));
                els.gallery.append(btn);
            });
        }
        updateButtons();
    }
    function getLiveOrSavedGlyph(char, allowCurrentUnsaved = true) {
        if (!char)
            return null;
        if (allowCurrentUnsaved && char === currentChar && strokes.length)
            return { char, strokes: cloneStrokes(strokes) };
        const saved = glyphs.get(char);
        return saved ? { char: saved.char, strokes: cloneStrokes(saved.strokes) } : null;
    }
    function charsFromText(text) {
        return Array.from((text || '').normalize('NFC')).filter(ch => ch.trim().length);
    }
    function resolveGlyphSequence(text, allowCurrentUnsaved = true) {
        const chars = charsFromText(text), records = [], missing = [];
        for (const ch of chars) {
            const g = getLiveOrSavedGlyph(ch, allowCurrentUnsaved);
            if (g)
                records.push(g);
            else
                missing.push(ch);
        }
        return { chars, records, missing };
    }
    function boundsOf(strokesData) {
        let xMin = Infinity, yMin = Infinity, xMax = -Infinity, yMax = -Infinity;
        for (const s of strokesData || []) {
            const radius = (Number(s.size) || 22) / 2;
            for (const p of s.points || []) {
                xMin = Math.min(xMin, p.x - radius);
                yMin = Math.min(yMin, p.y - radius);
                xMax = Math.max(xMax, p.x + radius);
                yMax = Math.max(yMax, p.y + radius);
            }
        }
        if (!Number.isFinite(xMin))
            return {
                xMin: 0,
                yMin: 0,
                xMax: 600,
                yMax: 600,
                width: 600,
                height: 600
            };
        return {
            xMin,
            yMin,
            xMax,
            yMax,
            width: Math.max(1, xMax - xMin),
            height: Math.max(1, yMax - yMin)
        };
    }
    function drawStrokeTo(target, st) {
        if (!st || !st.points.length)
            return;
        const p = st.points;
        target.lineCap = 'round';
        target.lineJoin = 'round';
        target.strokeStyle = '#283137';
        target.fillStyle = '#283137';
        target.lineWidth = st.size;
        if (p.length === 1) {
            target.beginPath();
            target.arc(p[0].x, p[0].y, st.size / 2, 0, Math.PI * 2);
            target.fill();
            return;
        }
        target.beginPath();
        target.moveTo(p[0].x, p[0].y);
        for (let i = 1; i < p.length; i++)
            target.lineTo(p[i].x, p[i].y);
        target.stroke();
    }
    function renderGlyphInRect(target, strokesData, x, y, w, h, padding = 72) {
        const box = boundsOf(strokesData), availW = Math.max(1, w - padding * 2), availH = Math.max(1, h - padding * 2);
        const scale = Math.min(availW / box.width, availH / box.height);
        const drawW = box.width * scale, drawH = box.height * scale;
        const offX = x + (w - drawW) / 2 - box.xMin * scale;
        const offY = y + (h - drawH) / 2 - box.yMin * scale;
        target.save();
        target.translate(offX, offY);
        target.scale(scale, scale);
        for (const s of strokesData)
            drawStrokeTo(target, s);
        target.restore();
    }
    function makeCanvas(width, height) {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        return canvas;
    }
    function canvasToBlob(canvas) {
        return new Promise((resolve, reject) => {
            if (canvas.toBlob) {
                canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('PNG 轉換失敗')), 'image/png');
                return;
            }
            try {
                const dataUrl = canvas.toDataURL('image/png');
                fetch(dataUrl).then(r => r.blob()).then(resolve, reject);
            }
            catch (e) {
                reject(e);
            }
        });
    }
    async function glyphToPNGBlob(glyph, size = 1024) {
        const canvas = makeCanvas(size, size), c = canvas.getContext('2d');
        c.clearRect(0, 0, size, size);
        renderGlyphInRect(c, glyph.strokes, 0, 0, size, size, 96);
        return canvasToBlob(canvas);
    }
    async function textToCompositePNGBlob(records) {
        const cell = 512, gap = 18, outer = 28, height = cell + outer * 2, width = Math.max(1, outer * 2 + records.length * cell + Math.max(0, records.length - 1) * gap);
        const canvas = makeCanvas(width, height), c = canvas.getContext('2d');
        c.clearRect(0, 0, width, height);
        records.forEach((g, index) => {
            const x = outer + index * (cell + gap);
            renderGlyphInRect(c, g.strokes, x, outer, cell, cell, 54);
        });
        return canvasToBlob(canvas);
    }
    function downloadBlob(blob, name) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = name;
        a.style.display = 'none';
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
    }
    async function blobToBytes(blob) {
        return new Uint8Array(await blob.arrayBuffer());
    }
    const CRC_TABLE = (() => {
        const table = new Uint32Array(256);
        for (let n = 0; n < 256; n++) {
            let c = n;
            for (let k = 0; k < 8; k++)
                c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
            table[n] = c >>> 0;
        }
        return table;
    })();
    function crc32(bytes) {
        let c = 0xFFFFFFFF;
        for (const b of bytes)
            c = CRC_TABLE[(c ^ b) & 255] ^ (c >>> 8);
        return (c ^ 0xFFFFFFFF) >>> 0;
    }
    function dosDateTime(d = new Date()) {
        const year = Math.max(1980, Math.min(2107, d.getFullYear()));
        const date = ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
        const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (Math.floor(d.getSeconds() / 2));
        return { date, time };
    }
    function u16(n) {
        return [n & 255, (n >>> 8) & 255];
    }
    function u32(n) {
        return [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
    }
    function concatBytes(parts) {
        const total = parts.reduce((sum, p) => sum + p.length, 0), out = new Uint8Array(total);
        let offset = 0;
        for (const p of parts) {
            out.set(p, offset);
            offset += p.length;
        }
        return out;
    }
    function makeZip(files) {
        const encoder = new TextEncoder(), localParts = [], centralParts = [];
        let offset = 0;
        const stamp = dosDateTime(new Date());
        for (const file of files) {
            const nameBytes = encoder.encode(file.name), data = file.bytes, crc = crc32(data), localOffset = offset;
            const local = Uint8Array.from([
                ...u32(0x04034B50),
                ...u16(20),
                ...u16(0x0800),
                ...u16(0),
                ...u16(stamp.time),
                ...u16(stamp.date),
                ...u32(crc),
                ...u32(data.length),
                ...u32(data.length),
                ...u16(nameBytes.length),
                ...u16(0),
                ...nameBytes
            ]);
            localParts.push(local, data);
            offset += local.length + data.length;
            const central = Uint8Array.from([
                ...u32(0x02014B50),
                ...u16(20),
                ...u16(20),
                ...u16(0x0800),
                ...u16(0),
                ...u16(stamp.time),
                ...u16(stamp.date),
                ...u32(crc),
                ...u32(data.length),
                ...u32(data.length),
                ...u16(nameBytes.length),
                ...u16(0),
                ...u16(0),
                ...u16(0),
                ...u16(0),
                ...u32(0),
                ...u32(localOffset),
                ...nameBytes
            ]);
            centralParts.push(central);
        }
        const centralBytes = concatBytes(centralParts), locals = concatBytes(localParts), end = Uint8Array.from([
            ...u32(0x06054B50),
            ...u16(0),
            ...u16(0),
            ...u16(files.length),
            ...u16(files.length),
            ...u32(centralBytes.length),
            ...u32(locals.length),
            ...u16(0)
        ]);
        return concatBytes([locals, centralBytes, end]);
    }
    function ensureUniqueNames(chars) {
        const seen = new Map();
        return chars.map(ch => {
            const count = (seen.get(ch) || 0) + 1;
            seen.set(ch, count);
            return count === 1 ? `${ch}.png` : `${ch}_${count}.png`;
        });
    }
    function reportMissing(missing) {
        if (!missing.length)
            return '';
        const uniq = [...new Set(missing)];
        return `缺字：${uniq.join('、')}`;
    }
    async function exportSinglePNG() {
        const glyph = getLiveOrSavedGlyph(currentChar, true);
        if (!glyph) {
            toast('目前這個字還沒有可輸出的筆畫。');
            return;
        }
        try {
            els.pngSingle.disabled = true;
            els.pngSingle.textContent = '正在輸出 PNG…';
            const blob = await glyphToPNGBlob(glyph, 1024);
            downloadBlob(blob, `${filename('')}_${glyph.char}.png`);
            toast(`已下載「${glyph.char}」的 PNG。`);
        }
        catch (e) {
            console.error(e);
            toast('PNG 輸出失敗：' + e.message);
        }
        finally {
            els.pngSingle.textContent = '↓ 下載目前字 PNG';
            updateButtons();
        }
    }
    async function exportLinePNG() {
        const { records, missing } = resolveGlyphSequence(els.pngText.value, true);
        if (!records.length) {
            toast('請先輸入至少一個已造好的字。');
            return;
        }
        try {
            els.pngLine.disabled = true;
            els.pngLine.textContent = '正在合成 PNG…';
            const blob = await textToCompositePNGBlob(records);
            const safeText = charsFromText(els.pngText.value).join('').slice(0, 24) || '文字';
            downloadBlob(blob, `${filename('')}_${safeText}.png`);
            toast(missing.length ? `合圖已下載，${reportMissing(missing)}` : '文字合圖 PNG 已下載。');
        }
        catch (e) {
            console.error(e);
            toast('PNG 輸出失敗：' + e.message);
        }
        finally {
            els.pngLine.textContent = '↓ 下載文字合圖 PNG';
            updateButtons();
        }
    }
    async function exportBatchPNGs() {
        const { records, missing } = resolveGlyphSequence(els.pngText.value, true);
        if (!records.length) {
            toast('請先輸入至少一個已造好的字。');
            return;
        }
        try {
            els.pngBatch.disabled = true;
            els.pngBatch.textContent = '正在批次輸出…';
            const names = ensureUniqueNames(records.map(r => r.char));
            for (let i = 0; i < records.length; i++) {
                const blob = await glyphToPNGBlob(records[i], 1024);
                downloadBlob(blob, `${fontName()}_${names[i]}`);
                await new Promise(r => setTimeout(r, 90));
            }
            toast(missing.length ? `批次 PNG 已開始下載，${reportMissing(missing)}` : `已開始下載 ${records.length} 張單字 PNG。`);
        }
        catch (e) {
            console.error(e);
            toast('批次 PNG 失敗：' + e.message);
        }
        finally {
            els.pngBatch.textContent = '↓ 批次下載單字 PNG';
            updateButtons();
        }
    }
    async function exportPNGZip() {
        const { records, missing } = resolveGlyphSequence(els.pngText.value, true);
        if (!records.length) {
            toast('請先輸入至少一個已造好的字。');
            return;
        }
        try {
            els.pngZip.disabled = true;
            els.pngZip.textContent = '正在製作 ZIP…';
            const names = ensureUniqueNames(records.map(r => r.char));
            const files = [];
            for (let i = 0; i < records.length; i++) {
                const blob = await glyphToPNGBlob(records[i], 1024);
                files.push({ name: names[i], bytes: await blobToBytes(blob) });
            }
            const zip = makeZip(files);
            download(zip, `${filename('')}_單字PNG.zip`, 'application/zip');
            toast(missing.length ? `ZIP 已下載，${reportMissing(missing)}` : `單字 PNG ZIP 已下載（${records.length} 張）。`);
        }
        catch (e) {
            console.error(e);
            toast('ZIP 輸出失敗：' + e.message);
        }
        finally {
            els.pngZip.textContent = '↓ 下載單字 PNG ZIP';
            updateButtons();
        }
    }
    function build() {
        return FontMaker.buildTTF([...glyphs.values()], fontName());
    }
    function filename(ext) {
        return fontName().replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 50) || '慢慢造字' + ext;
    }
    function download(bytes, name, type) {
        const blob = new Blob([bytes], { type }), url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = name;
        a.style.display = 'none';
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
    }
    async function exportTTF() {
        if (!glyphs.size) {
            toast('請先儲存一個字。');
            return;
        }
        try {
            els.export.disabled = true;
            els.export.textContent = '正在製作 TTF…';
            await new Promise(r => setTimeout(r, 20));
            const data = build();
            download(data, filename() + '.ttf', 'font/ttf');
            toast(`字型已輸出（${glyphs.size} 個字）。`);
        }
        catch (e) {
            console.error(e);
            toast('TTF 輸出失敗：' + e.message);
        }
        finally {
            els.export.textContent = '↓ 下載 TTF 字型';
            updateButtons();
        }
    }
    async function refreshPreview() {
        els.preview.textContent = els.previewInput.value;
        if (!glyphs.size) {
            els.preview.style.fontFamily = '';
            return;
        }
        const version = ++previewVersion;
        try {
            const data = build();
            const family = 'SlowHandPreview' + version;
            const face = new FontFace(family, data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
            await face.load();
            if (version !== previewVersion)
                return;
            if (previewFace) {
                document.fonts.delete(previewFace);
            }
            document.fonts.add(face);
            previewFace = face;
            els.preview.style.fontFamily = `"${family}","PingFang TC","Microsoft JhengHei",sans-serif`;
        }
        catch (e) {
            console.warn('預覽字型載入失敗', e);
            els.preview.style.fontFamily = '';
        }
    }
    function saveName() {
        try {
            localStorage.setItem('slowly-book-font-v1-name', els.font.value);
        }
        catch {
        }
    }
    function backup() {
        if (!glyphs.size)
            return;
        const data = {
            format: 'slow-hand-font',
            version: 1,
            fontName: fontName(),
            created: new Date().toISOString(),
            glyphs: [...glyphs.values()]
        };
        download(JSON.stringify(data, null, 2), filename() + '.json', 'application/json');
        toast('字庫備份已下載。');
    }
    async function restore(file) {
        if (!file)
            return;
        try {
            const txt = await file.text();
            if (txt.length > 35000000)
                throw new Error('備份檔過大');
            const data = JSON.parse(txt);
            if (data.format !== 'slow-hand-font' || !Array.isArray(data.glyphs))
                throw new Error('這不是慢慢造字的備份檔');
            if (data.glyphs.length > 8000)
                throw new Error('備份檔超過 8000 個字');
            const items = data.glyphs.map(validGlyph).filter(Boolean);
            if (!items.length)
                throw new Error('備份檔沒有可還原的字');
            if (!confirm(`準備還原 ${items.length} 個字；同名的字會被覆蓋。確定繼續嗎？`))
                return;
            if (isDirty && !confirm('目前畫布上的修改尚未儲存，仍要還原嗎？'))
                return;
            for (const item of items) {
                await dbSave(item);
                glyphs.set(item.char, item);
            }
            if (typeof data.fontName === 'string') {
                els.font.value = data.fontName.slice(0, 40);
                saveName();
            }
            strokes = glyphs.has(currentChar) ? cloneStrokes(glyphs.get(currentChar).strokes) : [];
            isDirty = false;
            render();
            renderGallery();
            await refreshPreview();
            toast(`成功還原 ${items.length} 個字。`);
        }
        catch (e) {
            console.error(e);
            toast('無法還原：' + e.message);
        }
        finally {
            els.file.value = '';
        }
    }
    async function init() {
        try {
            const n = localStorage.getItem('slowly-book-font-v1-name');
            if (n)
                els.font.value = n;
        }
        catch {
        }
        try {
            database = await openDB();
            storageMode = 'indexedDB';
            const records = await dbGetAll();
            for (const raw of records) {
                const g = validGlyph(raw);
                if (g)
                    glyphs.set(g.char, g);
            }
        }
        catch (e) {
            console.warn('IndexedDB 不可用，嘗試基本本機儲存', e);
            try {
                const raw = localStorage.getItem('slowly-book-font-v1-glyphs');
                if (raw) {
                    for (const item of JSON.parse(raw)) {
                        const g = validGlyph(item);
                        if (g)
                            glyphs.set(g.char, g);
                    }
                }
                localStorage.setItem('slowly-book-font-v1-storage-check', '1');
                storageMode = 'localStorage';
                toast('正在使用基本本機儲存；建議定期備份字庫 JSON。');
            }
            catch (error) {
                storageMode = 'memory';
                console.warn('本機儲存不可用', error);
                toast('這個瀏覽器無法永久儲存字庫，請使用 JSON 備份。');
            }
        }
        strokes = glyphs.has(currentChar) ? cloneStrokes(glyphs.get(currentChar).strokes) : [];
        renderGallery();
        resize();
        await refreshPreview();
    }
    els.canvas.addEventListener('pointerdown', pointerStart);
    els.canvas.addEventListener('pointermove', pointerMove);
    els.canvas.addEventListener('pointerup', pointerEnd);
    els.canvas.addEventListener('pointercancel', pointerEnd);
    window.addEventListener('resize', resize);
    window.addEventListener('beforeunload', event => {
        if (isDirty || drawing || (storageMode === 'memory' && glyphs.size)) {
            event.preventDefault();
            event.returnValue = '';
        }
    });
    if ('ResizeObserver' in window)
        new ResizeObserver(resize).observe(els.canvas);
    els.brush.addEventListener('input', () => els.brushLabel.textContent = els.brush.value + ' px');
    els.undo.addEventListener('click', () => {
        if (strokes.length) {
            strokes.pop();
            isDirty = true;
            render();
        }
    });
    els.clear.addEventListener('click', () => {
        if (strokes.length) {
            strokes = [];
            isDirty = true;
            render();
        }
    });
    els.save.addEventListener('click', save);
    els.del.addEventListener('click', remove);
    els.char.addEventListener('change', () => switchChar(cleanChar(els.char.value)).then(renderGallery));
    els.char.addEventListener('keydown', e => {
        if (e.key === 'Enter')
            els.char.blur();
    });
    els.font.addEventListener('change', () => {
        saveName();
        refreshPreview();
    });
    els.previewInput.addEventListener('input', () => els.preview.textContent = els.previewInput.value);
    els.pngText.addEventListener('input', updateButtons);
    els.export.addEventListener('click', exportTTF);
    els.pngSingle.addEventListener('click', exportSinglePNG);
    els.pngLine.addEventListener('click', exportLinePNG);
    els.pngBatch.addEventListener('click', exportBatchPNGs);
    els.pngZip.addEventListener('click', exportPNGZip);
    els.backup.addEventListener('click', backup);
    els.restore.addEventListener('click', () => els.file.click());
    els.file.addEventListener('change', () => restore(els.file.files[0]));
    init();
})();
