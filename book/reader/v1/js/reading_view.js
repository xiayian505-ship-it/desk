"use strict";

/* 書籍樣式與宿主隔離。以實際捲動座標翻頁，重新排版時使用文字定位。 */
class ReadingView {
    constructor(frame, callbacks) {
        this.frame = frame;
        this.callbacks = callbacks;
        this.root = null;
        this.viewport = null;
        this.vertical = false;
        this.rtl = false;
        this.horizontal = true;
        this.fixed = false;
        this.font_url = null;
        this.scroll_timer = null;
    }

    async load(book, index, settings, position = {}) {
        this.root = null;
        this.viewport = null;
        clearTimeout(this.scroll_timer);
        const html = await book.get_chapter_html(index);
        await new Promise(resolve => {
            this.frame.addEventListener("load", resolve, { once: true });
            this.frame.srcdoc = html;
        });
        const doc = this.frame.contentDocument;
        const win = this.frame.contentWindow;
        const body_style = win.getComputedStyle(doc.body);
        const html_style = win.getComputedStyle(doc.documentElement);
        const original_writing = body_style.writingMode !== "horizontal-tb" ? body_style.writingMode : html_style.writingMode;
        const original_direction = body_style.direction;
        this.fixed = Boolean(book.chapters[index].fixed);
        this.vertical = settings.direction === "vertical" || (settings.direction === "original" && original_writing.startsWith("vertical"));
        const writing_mode = this.vertical ? (settings.direction === "original" && original_writing === "vertical-lr" ? "vertical-lr" : "vertical-rl") : "horizontal-tb";
        this.rtl = this.vertical ? writing_mode === "vertical-rl" : (settings.direction === "original" && book.page_direction === "rtl");
        this.horizontal = this.fixed || this.vertical || settings.mode === "page";
        this.mode = this.fixed ? "page" : settings.mode;
        this.root = doc.createElement("div");
        this.root.id = "reader_content_root";
        this.viewport = doc.createElement("div");
        this.viewport.id = "reader_viewport";
        while (doc.body.firstChild) {
            this.root.append(doc.body.firstChild);
        }
        this.viewport.append(this.root);
        doc.body.append(this.viewport);
        const style = doc.createElement("style");
        style.textContent = this.layout_css(settings, writing_mode, original_direction, book);
        doc.head.append(style);
        // 先等內嵌字型／圖片，避免量測後又跳頁。
        await Promise.race([
            Promise.all([doc.fonts.ready, ...Array.from(doc.images, image => image.decode?.().catch(() => {}) || Promise.resolve())]),
            new Promise(resolve => setTimeout(resolve, 1200))
        ]);
        await new Promise(resolve => win.requestAnimationFrame(resolve));
        if (this.fixed) {
            this.scale_fixed();
        }
        if (position.fragment) {
            this.go_fragment(position.fragment);
        } else if (position.end) {
            this.set_distance(this.maximum());
        } else {
            this.restore(position);
        }
        this.bind(book.chapters[index].path);
        this.callbacks.change();
    }

    layout_css(settings, writing_mode, original_direction, book) {
        const margin = Number(settings.margin) || 20;
        const background = settings.background === "dark" ? "#252427" : settings.background === "warm" ? "#f6efdf" : settings.background === "custom" && /^#[0-9a-f]{6}$/i.test(settings.custom_background) ? settings.custom_background : settings.background === "white" ? "#ffffff" : "";
        const foreground = background ? (settings.background === "dark" || (settings.background === "custom" && this.is_dark(background)) ? "#eeeaf0" : "#27252a") : "";
        let family = "";
        if (this.font_url) {
            URL.revokeObjectURL(this.font_url);
            this.font_url = null;
        }
        if (settings.font === "serif") {
            family = '"Noto Serif TC", "PMingLiU", "Songti TC", serif';
        } else if (settings.font === "sans") {
            family = '"Noto Sans TC", "Microsoft JhengHei", sans-serif';
        } else if (settings.font === "custom" && settings.font_file instanceof Blob) {
            this.font_url = URL.createObjectURL(settings.font_file);
            family = '"ReaderCustom", serif';
        }
        const fixed_css = `
            html, body { margin: 0 !important; padding: 0 !important; width: 100% !important; height: 100% !important; overflow: hidden !important; }
            #reader_viewport { position: fixed !important; inset: 0 !important; overflow: hidden !important; }
            #reader_content_root { position: relative; transform-origin: top left; }
        `;
        if (this.fixed) {
            return fixed_css;
        }
        const layout = this.vertical ? `
            #reader_content_root { writing-mode: ${writing_mode} !important; direction: ltr !important; height: 100% !important; width: 100% !important; padding: ${margin}px; overflow: visible !important; }
        ` : settings.mode === "page" ? `
            #reader_content_root { writing-mode: horizontal-tb !important; direction: ${this.rtl ? "rtl" : "ltr"} !important; width: 100% !important; height: 100% !important; padding: ${margin}px; column-width: calc(100vw - ${margin * 2}px); column-gap: ${margin * 2}px; column-fill: auto; overflow: visible !important; }
        ` : `
            #reader_content_root { writing-mode: horizontal-tb !important; direction: ${original_direction === "rtl" ? "rtl" : "ltr"} !important; width: 100% !important; max-width: 760px; margin: auto; padding: ${margin}px; min-height: 100%; }
        `;
        const rules = [];
        if (settings.size > 0) {
            rules.push(`font-size: ${Number(settings.size)}px !important`);
        }
        if (family) {
            rules.push(`font-family: ${family} !important`);
        }
        if (settings.line_height > 0) {
            rules.push(`line-height: ${Number(settings.line_height)} !important`);
        }
        if (settings.letter_spacing !== 0) {
            rules.push(`letter-spacing: ${Number(settings.letter_spacing)}em !important`);
        }
        if (foreground) {
            rules.push(`color: ${foreground} !important`);
        }
        const paragraphs = [];
        if (settings.paragraph_spacing >= 0) {
            paragraphs.push(`margin-block-end: ${Number(settings.paragraph_spacing)}em !important`);
        }
        if (["start", "justify", "left"].includes(settings.align)) {
            paragraphs.push(`text-align: ${settings.align} !important`);
        }
        return `
            ${this.font_url ? `@font-face { font-family: ReaderCustom; src: url("${this.font_url}"); }` : ""}
            html, body { margin: 0 !important; padding: 0 !important; width: 100% !important; height: 100% !important; overflow: hidden !important; writing-mode: horizontal-tb !important; direction: ltr !important; }
            #reader_viewport { position: fixed !important; inset: 0 !important; direction: ${this.rtl && this.horizontal ? "rtl" : "ltr"} !important; overflow: ${settings.mode === "page" ? "hidden" : this.vertical ? "auto hidden" : "hidden auto"} !important; }
            #reader_content_root { box-sizing: border-box !important; ${background ? `background: ${background} !important;` : ""} }
            ${background ? `html, body, #reader_viewport { background: ${background} !important; }` : ""}
            ${layout}
            #reader_content_root img, #reader_content_root svg { max-width: calc(100vw - ${margin * 2}px) !important; max-height: calc(100vh - ${margin * 2}px) !important; object-fit: contain; }
            ${rules.length ? `#reader_content_root, #reader_content_root *:not(svg):not(svg *) { ${rules.join("; ")}; }` : ""}
            ${paragraphs.length ? `#reader_content_root p { ${paragraphs.join("; ")}; }` : ""}
            ${settings.direction !== "original" ? `#reader_content_root *:not(svg):not(svg *) { writing-mode: ${writing_mode} !important; }` : ""}
            ::highlight(reader_marks) { background-color: #e0c8de; color: #302f37; }
        `;
    }

    is_dark(hex) {
        const rgb = [1, 3, 5].map(start => parseInt(hex.slice(start, start + 2), 16));
        return rgb[0] * 0.299 + rgb[1] * 0.587 + rgb[2] * 0.114 < 135;
    }

    scale_fixed() {
        const meta = this.root.ownerDocument.querySelector('meta[name="viewport"]')?.content || "";
        const width = Number(meta.match(/width\s*=\s*(\d+)/i)?.[1]);
        const height = Number(meta.match(/height\s*=\s*(\d+)/i)?.[1]);
        if (width && height) {
            const scale = Math.min(this.viewport.clientWidth / width, this.viewport.clientHeight / height);
            Object.assign(this.root.style, { width: `${width}px`, height: `${height}px`, transform: `scale(${scale})`, marginLeft: `${(this.viewport.clientWidth - width * scale) / 2}px`, marginTop: `${(this.viewport.clientHeight - height * scale) / 2}px` });
        } else {
            this.root.style.maxWidth = "100%";
            this.root.style.maxHeight = "100%";
            for (const image of this.root.querySelectorAll("img, svg")) {
                image.style.maxWidth = "100%";
                image.style.maxHeight = "100vh";
            }
        }
    }

    maximum() {
        if (!this.viewport || this.fixed) {
            return 0;
        }
        return Math.max(0, this.horizontal ? this.viewport.scrollWidth - this.viewport.clientWidth : this.viewport.scrollHeight - this.viewport.clientHeight);
    }

    distance() {
        if (!this.viewport || this.fixed) {
            return 0;
        }
        return this.horizontal ? Math.abs(this.viewport.scrollLeft) : this.viewport.scrollTop;
    }

    set_distance(value) {
        if (!this.viewport) {
            return;
        }
        const distance = Math.max(0, Math.min(this.maximum(), value));
        if (this.horizontal) {
            this.viewport.scrollLeft = this.rtl ? -distance : distance;
        } else {
            this.viewport.scrollTop = distance;
        }
    }

    step() {
        if (!this.viewport) {
            return 1;
        }
        return Math.max(1, this.horizontal ? this.viewport.clientWidth : this.viewport.clientHeight * 0.9);
    }

    move(direction) {
        const current = this.distance();
        const maximum = this.maximum();
        if ((direction > 0 && current >= maximum - 2) || (direction < 0 && current <= 2)) {
            return false;
        }
        this.set_distance(current + direction * this.step());
        this.callbacks.change();
        return true;
    }

    capture() {
        if (!this.root || !this.viewport || !this.viewport.clientWidth) {
            return null;
        }
        return {
            offset: ReaderPosition.visible_offset(this.root, this.viewport, this.vertical, this.rtl),
            fraction: this.maximum() ? this.distance() / this.maximum() : 0
        };
    }

    reveal(rect) {
        const bounds = this.viewport.getBoundingClientRect();
        const delta = this.horizontal ? (this.rtl ? bounds.right - rect.right : rect.left - bounds.left) : rect.top - bounds.top;
        const destination = this.distance() + delta;
        if (this.mode === "page" && !this.vertical && this.horizontal) {
            this.set_distance(Math.floor(Math.max(0, destination) / this.step()) * this.step());
        } else {
            this.set_distance(destination - 12);
        }
    }

    restore(position) {
        if (!this.root || this.fixed) {
            return;
        }
        if (Number.isFinite(position.offset)) {
            const range = ReaderPosition.range_at(this.root, position.offset);
            const rect = range?.getBoundingClientRect();
            if (rect && rect.width && rect.height) {
                this.reveal(rect);
                return;
            }
        }
        this.set_distance((position.fraction || 0) * this.maximum());
    }

    go_fragment(fragment) {
        try {
            const target = this.root.ownerDocument.getElementById(decodeURIComponent(fragment));
            if (target && this.root.contains(target)) {
                this.reveal(target.getBoundingClientRect());
            }
        } catch (error) {
            console.warn("章節錨點無法解析", error);
        }
    }

    mark(notes) {
        const win = this.frame.contentWindow;
        if (!win.CSS?.highlights || !win.Highlight || !this.root) {
            return;
        }
        const ranges = notes.map(note => ReaderPosition.range_at(this.root, note.start, note.end)).filter(Boolean);
        win.CSS.highlights.set("reader_marks", new win.Highlight(...ranges));
    }

    bind(chapter_path) {
        const doc = this.frame.contentDocument;
        let touch_start;
        this.viewport.addEventListener("scroll", () => {
            clearTimeout(this.scroll_timer);
            this.scroll_timer = setTimeout(() => this.callbacks.change(), 120);
        });
        doc.addEventListener("click", event => {
            const anchor = event.target.closest?.("a[href]");
            if (!anchor) {
                return;
            }
            event.preventDefault();
            const href = anchor.getAttribute("href");
            if (!href || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(href)) {
                return;
            }
            try {
                this.callbacks.link(href.startsWith("#") ? chapter_path : resolve_epub_path(chapter_path, href), href.split("#").slice(1).join("#"));
            } catch (error) {
                console.warn(error);
            }
        });
        doc.addEventListener("touchstart", event => {
            const touch = event.changedTouches[0];
            touch_start = touch ? { x: touch.clientX, y: touch.clientY } : null;
        }, { passive: true });
        doc.addEventListener("touchend", event => {
            if (!touch_start || this.mode !== "page" || !doc.getSelection()?.isCollapsed) {
                touch_start = null;
                return;
            }
            const touch = event.changedTouches[0];
            const x = touch.clientX - touch_start.x;
            const y = touch.clientY - touch_start.y;
            touch_start = null;
            if (Math.abs(x) > 45 && Math.abs(x) > Math.abs(y) * 1.3) {
                this.callbacks.move((x < 0 ? 1 : -1) * (this.rtl ? -1 : 1));
            }
        }, { passive: true });
        doc.addEventListener("selectionchange", () => {
            if (this.root?.ownerDocument === doc) {
                this.callbacks.selection(ReaderPosition.selection_offsets(this.root, doc.getSelection()));
            }
        });
        doc.addEventListener("keydown", event => {
            if (["ArrowLeft", "ArrowRight", "PageUp", "PageDown"].includes(event.key)) {
                event.preventDefault();
                const direction = event.key === "ArrowLeft" ? (this.rtl ? 1 : -1) : event.key === "ArrowRight" ? (this.rtl ? -1 : 1) : event.key === "PageUp" ? -1 : 1;
                this.callbacks.move(direction);
            }
        });
    }

    close() {
        clearTimeout(this.scroll_timer);
        this.root = null;
        this.viewport = null;
        this.frame.removeAttribute("srcdoc");
        if (this.font_url) {
            URL.revokeObjectURL(this.font_url);
            this.font_url = null;
        }
    }
}
