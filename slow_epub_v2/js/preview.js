/* Read the exact generated EPUB Blob. The sandbox never executes book scripts. */
(function () {
    "use strict";
    const element = (id) => document.getElementById(id);
    let book = null;
    let index = 0;
    let font_size = 18;
    let vertical = false;
    let generation = 0;
    let loading = false;

    function mark_current_chapter() {
        for (const button of element("preview_toc_list").querySelectorAll("button[data-index]")) {
            if (Number(button.dataset.index) === index) {
                button.setAttribute("aria-current", "location");
            } else {
                button.removeAttribute("aria-current");
            }
        }
    }

    function close_toc() {
        const drawer = element("preview_toc_dialog");
        if (drawer.open) drawer.close();
    }

    function build_toc() {
        const list = element("preview_toc_list");
        list.replaceChildren();
        const linked_paths = new Set();

        function append_entry(entry) {
            const target = book.chapters.findIndex((chapter) => chapter.path === entry.path);
            const row = document.createElement(target < 0 ? "div" : "button");
            row.className = target < 0 ? "preview-toc-group" : "preview-toc-entry";
            row.style.paddingInlineStart = `${1 + Math.min(6, Math.max(0, entry.depth || 0)) * 1.25}rem`;
            row.textContent = entry.title || "未命名頁面";
            if (target >= 0) {
                linked_paths.add(entry.path);
                row.type = "button";
                row.dataset.index = String(target);
                row.onclick = async () => {
                    close_toc();
                    index = target;
                    await render(entry.fragment || "");
                };
            }
            list.append(row);
        }

        // Use the actual EPUB nav hierarchy, not the flattened spine.
        for (const entry of book.toc) append_entry(entry);
        const unlisted = book.chapters.filter((chapter) => !linked_paths.has(chapter.path));
        if (unlisted.length) {
            const heading = document.createElement("div");
            heading.className = "preview-toc-group";
            heading.textContent = "其他內頁";
            list.append(heading);
            for (const chapter of unlisted) append_entry({ ...chapter, depth: 1 });
        }
        mark_current_chapter();
    }

    function open_toc() {
        if (!book) return;
        const drawer = element("preview_toc_dialog");
        mark_current_chapter();
        drawer.showModal();
        element("preview_toc_list").querySelector('[aria-current="location"]')?.scrollIntoView({ block: "nearest" });
    }

    async function render(fragment = "", end = false) {
        const version = ++generation;
        loading = true;
        const frame = element("preview_frame");
        const html = await book.get_chapter_html(index, "scroll", font_size);
        if (version !== generation) return;
        frame.onload = () => {
            if (version !== generation) return;
            loading = false;
            const doc = frame.contentDocument;
            const style = doc.createElement("style");
            style.textContent = vertical ? `
                html { writing-mode: vertical-rl; overflow: auto !important; height: 100% !important; }
                body { height: 100% !important; width: auto !important; max-width: none !important; padding: 16px !important; box-sizing: border-box; overflow: visible !important; margin: 0 !important; }
            ` : "";
            doc.head.append(style);
            doc.addEventListener("click", async (event) => {
                const anchor = event.target.closest("a[href]");
                if (!anchor) return;
                event.preventDefault();
                const href = anchor.getAttribute("href");
                if (/^(?:[a-z]+:|\/\/)/i.test(href)) return;
                const [path, target] = href.split("#");
                const chapter_path = path ? resolve_epub_path(book.chapters[index].path, path) : book.chapters[index].path;
                const next = book.chapters.findIndex((entry) => entry.path === chapter_path);
                if (next < 0) return;
                if (next === index) {
                    doc.getElementById(decodeURIComponent(target || ""))?.scrollIntoView();
                } else {
                    index = next;
                    await render(target);
                }
            });
            if (fragment) doc.getElementById(decodeURIComponent(fragment))?.scrollIntoView();
            else if (end) {
                const scroll = doc.scrollingElement;
                if (vertical) scroll.scrollLeft = -scroll.scrollWidth;
                else scroll.scrollTop = scroll.scrollHeight;
            }
        };
        frame.srcdoc = html;
        mark_current_chapter();
        element("preview_status").textContent = `${index + 1} / ${book.chapters.length}`;
    }

    async function move(delta) {
        if (!book || loading) return;
        const doc = element("preview_frame").contentDocument;
        const scroll = doc.scrollingElement;
        const position = vertical ? -scroll.scrollLeft : scroll.scrollTop;
        const limit = vertical ? scroll.scrollWidth - scroll.clientWidth : scroll.scrollHeight - scroll.clientHeight;
        if ((delta > 0 && position < limit - 3) || (delta < 0 && position > 3)) {
            if (vertical) scroll.scrollLeft -= delta * scroll.clientWidth * 0.9;
            else scroll.scrollTop += delta * scroll.clientHeight * 0.9;
        } else if (index + delta >= 0 && index + delta < book.chapters.length) {
            index += delta;
            await render("", delta < 0);
        }
    }

    async function open(blob, direction) {
        close();
        book = await LocalEpubBook.open(blob);
        vertical = direction === "vertical";
        index = 0;
        build_toc();
        await render();
    }

    function close() {
        generation += 1;
        loading = false;
        close_toc();
        element("preview_toc_list").replaceChildren();
        book?.close();
        book = null;
        element("preview_frame").onload = null;
        element("preview_frame").srcdoc = "";
    }

    function bind() {
        element("preview_toc_open").onclick = open_toc;
        element("preview_toc_close").onclick = close_toc;
        element("preview_toc_dialog").addEventListener("click", (event) => {
            if (event.target !== event.currentTarget) return;
            const bounds = event.currentTarget.getBoundingClientRect();
            if (event.clientX < bounds.left || event.clientX > bounds.right ||
                event.clientY < bounds.top || event.clientY > bounds.bottom) {
                close_toc();
            }
        });
        element("preview_prev").onclick = () => move(-1);
        element("preview_next").onclick = () => move(1);
        element("preview_smaller").onclick = () => {
            font_size = Math.max(12, font_size - 2);
            render();
        };
        element("preview_larger").onclick = () => {
            font_size = Math.min(36, font_size + 2);
            render();
        };
    }

    window.SlowPreview = { open, close, bind };
}());
