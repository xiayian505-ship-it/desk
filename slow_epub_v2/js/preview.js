/* Read the exact generated EPUB Blob. The sandbox never executes book scripts. */
(function () {
    "use strict";
    const element = (id) => document.getElementById(id);
    let book = null;
    let index = 0;
    let font_size = 18;
    let vertical = false;
    let generation = 0;

    async function render(fragment = "", end = false) {
        const version = ++generation;
        const frame = element("preview_frame");
        const html = await book.get_chapter_html(index, "scroll", font_size);
        if (version !== generation) return;
        frame.onload = () => {
            if (version !== generation) return;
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
        element("preview_chapter").value = String(index);
        element("preview_status").textContent = `${index + 1} / ${book.chapters.length}`;
    }

    async function move(delta) {
        if (!book) return;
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
        const select = element("preview_chapter");
        select.replaceChildren(...book.chapters.map((entry, number) => new Option(entry.title, String(number))));
        await render();
    }

    function close() {
        generation += 1;
        book?.close();
        book = null;
        element("preview_frame").onload = null;
        element("preview_frame").srcdoc = "";
    }

    function bind() {
        element("preview_chapter").onchange = async (event) => {
            index = Number(event.target.value);
            await render();
        };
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
