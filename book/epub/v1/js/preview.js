/* 預覽與下載使用相同 EPUB Blob。解析及排版直接引用 reader/v1 的核心，
 * 不建立閱讀器書庫紀錄，亦不套用讀者的全域偏好。 */
(function () {
    "use strict";

    const element = id => document.getElementById(id);
    const settings = {
        direction: "original",
        mode: "page",
        font: "original",
        size: 0,
        line_height: 0,
        paragraph_spacing: -1,
        letter_spacing: 0,
        margin: 20,
        align: "original",
        background: "original"
    };
    let book = null;
    let index = 0;
    let loading = false;
    let view = null;

    function report(error) {
        console.error(error);
        element("preview_status").textContent = error.message || String(error);
    }

    function update_status() {
        if (!book || !view) {
            return;
        }
        const chapter = book.chapters[index];
        const page = Math.round(view.distance() / view.step()) + 1;
        const pages = Math.ceil(view.maximum() / view.step()) + 1;
        element("preview_status").textContent = `${chapter.title}｜${index + 1}/${book.chapters.length} 章｜${page}/${pages} 頁`;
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
        if (drawer.open) {
            drawer.close();
        }
    }

    function build_toc() {
        const list = element("preview_toc_list");
        list.replaceChildren();
        const linked_paths = new Set();

        function append_entry(entry) {
            const target = book.chapters.findIndex(chapter => chapter.path === entry.path);
            const row = document.createElement(target < 0 ? "div" : "button");
            row.className = target < 0 ? "preview-toc-group" : "preview-toc-entry";
            row.style.paddingInlineStart = `${1 + Math.min(6, Math.max(0, entry.depth || 0)) * 1.25}rem`;
            row.textContent = entry.title || "未命名頁面";
            if (target >= 0) {
                linked_paths.add(entry.path);
                row.type = "button";
                row.dataset.index = String(target);
                row.onclick = () => {
                    close_toc();
                    jump(entry.path, entry.fragment || "").catch(report);
                };
            }
            list.append(row);
        }

        for (const entry of book.toc) {
            append_entry(entry);
        }
        const unlisted = book.chapters.filter(chapter => !linked_paths.has(chapter.path));
        if (unlisted.length) {
            const heading = document.createElement("div");
            heading.className = "preview-toc-group";
            heading.textContent = "其他內頁";
            list.append(heading);
            for (const chapter of unlisted) {
                append_entry({ ...chapter, depth: 1 });
            }
        }
    }

    async function render(position = {}) {
        if (!book || loading) {
            return;
        }
        loading = true;
        element("preview_download").disabled = true;
        try {
            await view.load(book, index, settings, position);
        } finally {
            loading = false;
            element("preview_download").disabled = false;
        }
    }

    async function jump(path, fragment) {
        if (!book || loading) {
            return;
        }
        const target = book.chapters.findIndex(chapter => chapter.path === path);
        if (target < 0) {
            return;
        }
        if (target === index && fragment) {
            view.go_fragment(fragment);
        } else {
            index = target;
            await render({ fragment });
        }
    }

    async function move(delta) {
        if (!book || loading || view.move(delta)) {
            return;
        }
        if (index + delta >= 0 && index + delta < book.chapters.length) {
            index += delta;
            await render({ end: delta < 0 });
        }
    }

    async function change_size(delta) {
        if (!book || loading) {
            return;
        }
        const position = view.capture() || {};
        settings.size = Math.min(36, Math.max(12, (settings.size || 18) + delta));
        await render(position);
    }

    async function open(blob) {
        close();
        settings.size = 0;
        book = await LocalEpubBook.open(blob);
        view = new ReadingView(element("preview_frame"), {
            change: update_status,
            move: delta => move(delta).catch(report),
            link: (path, fragment) => jump(path, fragment).catch(report),
            selection: () => {}
        });
        index = 0;
        build_toc();
        await render();
    }

    function close() {
        close_toc();
        view?.close();
        book?.close();
        book = null;
        view = null;
        loading = false;
        element("preview_toc_list").replaceChildren();
    }

    function bind() {
        element("preview_toc_open").onclick = () => {
            if (!book || loading) {
                return;
            }
            update_status();
            element("preview_toc_dialog").showModal();
            element("preview_toc_list").querySelector('[aria-current="location"]')?.scrollIntoView({ block: "nearest" });
        };
        element("preview_toc_close").onclick = close_toc;
        element("preview_toc_dialog").addEventListener("click", event => {
            if (event.target !== event.currentTarget) {
                return;
            }
            const bounds = event.currentTarget.getBoundingClientRect();
            if (event.clientX < bounds.left || event.clientX > bounds.right ||
                event.clientY < bounds.top || event.clientY > bounds.bottom) {
                close_toc();
            }
        });
        element("preview_prev").onclick = () => move(-1).catch(report);
        element("preview_next").onclick = () => move(1).catch(report);
        element("preview_smaller").onclick = () => change_size(-2).catch(report);
        element("preview_larger").onclick = () => change_size(2).catch(report);
    }

    window.SlowPreview = { open, close, bind };
})();
