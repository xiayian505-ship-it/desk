"use strict";

(() => {
    const $ = id => document.getElementById(id);
    const defaults = {
        direction: "original", mode: "page", font: "original", size: 0,
        line_height: 0, paragraph_spacing: -1, letter_spacing: 0, margin: 20,
        align: "original", background: "original", custom_background: "#f6efdf", font_file: null
    };
    const state = {
        books: [], book: null, entry: null, record: null, chapter: 0,
        global_settings: { ...defaults }, settings: { ...defaults }, busy: false,
        selection: null, note_selection: null, panel: "toc", collapsed: new Set(),
        save_timer: null, resize_timer: null, cover_urls: []
    };
    const frame = $("reader_frame");
    const view = new ReadingView(frame, {
        change: on_change,
        move: direction => move(direction),
        link: (path, fragment) => jump(path, fragment),
        selection: selection => {
            state.selection = selection;
            $("selection_tools").hidden = !selection;
        }
    });

    function notice(message = "") {
        $("reader_notice").textContent = message;
        $("reader_notice").hidden = !message;
    }

    function report(error) {
        console.error(error);
        notice(error.message || String(error));
    }

    function button(text, handler, class_name = "book_button") {
        const element = document.createElement("button");
        element.type = "button";
        element.className = class_name;
        element.textContent = text;
        element.addEventListener("click", handler);
        return element;
    }

    async function guarded(action) {
        if (state.busy) {
            return;
        }
        state.busy = true;
        notice();
        try {
            await action();
        } catch (error) {
            report(error);
        } finally {
            state.busy = false;
            update_status();
        }
    }

    function location_snapshot() {
        const position = view.capture();
        return position ? { chapter: state.chapter, ...position } : state.record?.position;
    }

    function on_change() {
        if (!state.record || !view.root) {
            return;
        }
        state.record.position = location_snapshot();
        update_status();
        schedule_save();
    }

    function schedule_save() {
        clearTimeout(state.save_timer);
        state.save_timer = setTimeout(() => save_record().catch(report), 250);
    }

    async function save_record(capture = true) {
        clearTimeout(state.save_timer);
        if (!state.record) {
            return;
        }
        if (capture && view.root) {
            state.record.position = location_snapshot();
        }
        state.record.settings = { ...state.settings };
        state.record.updated = Date.now();
        await ReaderStorage.put_record(structuredClone(state.record));
    }

    function update_status() {
        if (!state.book || !view.root) {
            return;
        }
        const chapter = state.book.chapters[state.chapter];
        const total = Math.max(1, Math.ceil(view.maximum() / view.step()) + 1);
        const page = Math.min(total, Math.round(view.distance() / view.step()) + 1);
        $("page_status").textContent = `${chapter.title}｜${state.chapter + 1}/${state.book.chapters.length} 章${view.mode === "page" && !view.fixed ? `｜${page}/${total} 頁` : ""}`;
        $("left_page").textContent = view.rtl ? "下一頁" : "上一頁";
        $("right_page").textContent = view.rtl ? "上一頁" : "下一頁";
        const at_start = state.chapter === 0 && view.distance() <= 2;
        const at_end = state.chapter === state.book.chapters.length - 1 && view.distance() >= view.maximum() - 2;
        $("left_page").disabled = state.busy || (view.rtl ? at_end : at_start);
        $("right_page").disabled = state.busy || (view.rtl ? at_start : at_end);
        $("settings_button").disabled = state.busy;
    }

    async function refresh_library() {
        const entries = await ReaderStorage.list();
        state.books = await Promise.all(entries.map(async entry => {
            const record = await ReaderStorage.get_record(entry.id);
            return { ...entry, updated: record?.updated || 0, position: record?.position };
        }));
        render_library();
    }

    function render_library() {
        for (const url of state.cover_urls) {
            URL.revokeObjectURL(url);
        }
        state.cover_urls = [];
        const list = $("library_list");
        list.replaceChildren();
        $("library_controls").hidden = !state.books.length;
        const query = $("library_search").value.trim().toLocaleLowerCase();
        const sort = $("library_sort").value;
        const entries = state.books.filter(entry => `${entry.title} ${entry.author}`.toLocaleLowerCase().includes(query));
        entries.sort((left, right) => sort === "title" ? left.title.localeCompare(right.title, "zh-Hant") : sort === "added" ? right.added - left.added : right.updated - left.updated || right.added - left.added);
        for (const entry of entries) {
            const card = document.createElement("article");
            card.className = "library_entry";
            const open = button("", () => guarded(() => open_book(entry.id)), "library_open");
            if (entry.cover) {
                const image = document.createElement("img");
                image.className = "library_cover";
                image.alt = "";
                const url = URL.createObjectURL(entry.cover);
                state.cover_urls.push(url);
                image.src = url;
                open.append(image);
            }
            const title = document.createElement("strong");
            title.textContent = entry.title;
            open.append(title);
            const meta = document.createElement("span");
            meta.className = "library_meta";
            meta.textContent = [entry.author, entry.position ? `${entry.position.chapter + 1}/${entry.chapters} 章` : ""].filter(Boolean).join("｜");
            open.append(meta);
            card.append(open, button("移除", () => guarded(async () => {
                if (!confirm(`移除《${entry.title}》及閱讀紀錄？`)) {
                    return;
                }
                if (state.entry?.id === entry.id) {
                    await close_book();
                }
                await ReaderStorage.remove_book(entry.id);
                await refresh_library();
            }), "book_text_button"));
            list.append(card);
        }
    }

    async function import_books(files) {
        let last_id = null;
        const failures = [];
        for (const file of files) {
            let book;
            try {
                const id = await ReaderStorage.identify(file);
                if (!await ReaderStorage.get_book(id)) {
                    book = await LocalEpubBook.open(file);
                    let cover = null;
                    if (book.cover_path) {
                        try {
                            const item = Array.from(book.manifest.values()).find(item => item.path === book.cover_path);
                            cover = new Blob([await book.zip.read_bytes(book.cover_path)], { type: item?.media_type || "image/png" });
                        } catch (error) {
                            console.warn("無法讀取封面", error);
                        }
                    }
                    await ReaderStorage.put_book({ id, title: book.book_title, author: book.author, filename: file.name, file, cover, chapters: book.chapters.length, added: Date.now() });
                }
                last_id = id;
            } catch (error) {
                failures.push(`${file.name}：${error.message}`);
            } finally {
                book?.close();
            }
        }
        await refresh_library();
        if (last_id) {
            await open_book(last_id);
        }
        if (failures.length) {
            notice(failures.join("；"));
        }
    }

    async function close_book() {
        await save_record();
        state.book?.close();
        state.book = null;
        state.entry = null;
        state.record = null;
        view.close();
        state.selection = null;
        $("selection_tools").hidden = true;
    }

    async function open_book(id) {
        const entry = await ReaderStorage.get_book(id);
        if (!entry) {
            return;
        }
        const book = await LocalEpubBook.open(entry.file);
        const record = await ReaderStorage.get_record(id) || { id, position: { chapter: 0, offset: 0 }, bookmarks: [], notes: [] };
        await close_book();
        state.book = book;
        state.entry = entry;
        state.record = record;
        state.record.bookmarks ||= [];
        state.record.notes ||= [];
        state.settings = { ...defaults, ...state.global_settings, ...record.settings };
        state.collapsed.clear();
        $("book_title").textContent = entry.title;
        $("library_view").hidden = true;
        $("reading_view").hidden = false;
        await render_chapter(Math.max(0, Math.min(book.chapters.length - 1, record.position?.chapter || 0)), record.position);
        await ReaderStorage.put_setting("last_book", id);
    }

    async function show_library() {
        await close_book();
        toggle_fullscreen(false);
        $("reading_view").hidden = true;
        $("library_view").hidden = false;
        await ReaderStorage.put_setting("last_book", null);
        await refresh_library();
    }

    async function render_chapter(index, position = {}) {
        if (!state.book || index < 0 || index >= state.book.chapters.length) {
            return;
        }
        state.chapter = index;
        state.selection = null;
        $("selection_tools").hidden = true;
        await view.load(state.book, index, state.settings, position);
        view.mark(state.record.notes.filter(note => note.chapter === index));
        on_change();
    }

    async function move(direction) {
        await guarded(async () => {
            if (state.book && !view.move(direction)) {
                await render_chapter(state.chapter + direction, direction < 0 ? { end: true } : {});
            }
        });
    }

    async function jump(path, fragment) {
        await guarded(async () => {
            const index = state.book.chapters.findIndex(chapter => chapter.path === path);
            if (index < 0) {
                return;
            }
            if (index === state.chapter && fragment) {
                view.go_fragment(fragment);
                on_change();
            } else {
                await render_chapter(index, { fragment });
            }
            $("reader_sidebar").close();
        });
    }

    function toc_tree(entries) {
        const root = [];
        const stack = [];
        entries.forEach((entry, index) => {
            const node = { ...entry, index, children: [] };
            while (stack.length && stack.at(-1).depth >= node.depth) {
                stack.pop();
            }
            (stack.at(-1)?.children || root).push(node);
            stack.push(node);
        });
        return root;
    }

    function render_toc(nodes, active_index) {
        const list = document.createElement("ul");
        list.className = "toc_tree";
        for (const node of nodes) {
            const item = document.createElement("li");
            const row = document.createElement("div");
            row.className = "toc_row";
            const link = button(node.title, () => {
                if (node.path) {
                    jump(node.path, node.fragment);
                } else {
                    toggle();
                }
            }, "toc_link");
            if (node.index === active_index) {
                link.setAttribute("aria-current", "location");
            }
            row.append(link);
            item.append(row);
            if (node.children.length) {
                const child_list = render_toc(node.children, active_index);
                child_list.hidden = state.collapsed.has(node.index);
                const arrow = button(child_list.hidden ? "＋" : "−", toggle_children, "toc_toggle");
                arrow.setAttribute("aria-label", "展開或收合子章節");
                arrow.setAttribute("aria-expanded", String(!child_list.hidden));
                row.append(arrow);
                item.append(child_list);
                function toggle_children() {
                    child_list.hidden = !child_list.hidden;
                    arrow.textContent = child_list.hidden ? "＋" : "−";
                    arrow.setAttribute("aria-expanded", String(!child_list.hidden));
                    if (child_list.hidden) {
                        state.collapsed.add(node.index);
                    } else {
                        state.collapsed.delete(node.index);
                    }
                }
            }
            function toggle() {
                row.querySelector(".toc_toggle")?.click();
            }
            list.append(item);
        }
        return list;
    }

    function active_toc_index() {
        const path = state.book.chapters[state.chapter].path;
        const entries = state.book.toc;
        const candidates = entries.map((entry, index) => ({ entry, index })).filter(item => item.entry.path === path);
        let active = candidates[0]?.index ?? -1;
        // 同一 XHTML 有多個目錄錨點時，選擇目前位置之前最近的錨點。
        if (view.root && candidates.length > 1) {
            const bounds = view.viewport.getBoundingClientRect();
            for (const { entry, index } of candidates) {
                try {
                    const target = view.root.ownerDocument.getElementById(decodeURIComponent(entry.fragment));
                    const rect = target?.getBoundingClientRect();
                    if (!rect || (view.horizontal ? (view.rtl ? rect.right >= bounds.left : rect.left <= bounds.right) : rect.top <= bounds.bottom)) {
                        active = index;
                    }
                } catch (error) {
                    console.warn(error);
                }
            }
        }
        return active;
    }

    function open_sidebar(panel) {
        if (!state.book) {
            return;
        }
        state.panel = panel;
        for (const tab of document.querySelectorAll("[data-panel]")) {
            tab.setAttribute("aria-pressed", String(tab.dataset.panel === panel));
        }
        render_sidebar();
        if (!$("reader_sidebar").open) {
            $("reader_sidebar").showModal();
        }
        $("sidebar_content").querySelector('[aria-current="location"]')?.scrollIntoView({ block: "nearest" });
    }

    function render_sidebar() {
        const content = $("sidebar_content");
        content.replaceChildren();
        if (state.panel === "toc") {
            const active = active_toc_index();
            const tree = toc_tree(state.book.toc);
            function expand_active(nodes) {
                let contains = false;
                for (const node of nodes) {
                    if (expand_active(node.children) || node.index === active) {
                        state.collapsed.delete(node.index);
                        contains = true;
                    }
                }
                return contains;
            }
            expand_active(tree);
            content.append(render_toc(tree, active));
            return;
        }
        const key = state.panel === "bookmarks" ? "bookmarks" : "notes";
        if (key === "bookmarks") {
            content.append(button("新增目前位置", () => add_bookmark()));
        }
        for (const item of state.record[key]) {
            const row = document.createElement("div");
            row.className = "annotation_row";
            row.append(button(state.book.chapters[item.chapter]?.title || "", () => guarded(async () => {
                await render_chapter(item.chapter, { offset: item.start ?? item.offset, fraction: item.fraction });
                $("reader_sidebar").close();
            }), "book_text_button"));
            for (const value of [item.quote, item.note]) {
                if (value) {
                    const text = document.createElement("p");
                    text.textContent = value;
                    row.append(text);
                }
            }
            row.append(button("刪除", () => {
                state.record[key] = state.record[key].filter(entry => entry.id !== item.id);
                view.mark(state.record.notes.filter(note => note.chapter === state.chapter));
                save_record().catch(report);
                render_sidebar();
            }, "book_text_button"));
            content.append(row);
        }
    }

    function add_bookmark() {
        const position = location_snapshot();
        if (!position) {
            return;
        }
        state.record.bookmarks.push({ id: crypto.randomUUID(), ...position });
        save_record().catch(report);
        open_sidebar("bookmarks");
    }

    function save_annotation(selection, note = "") {
        if (!selection || !state.record) {
            return;
        }
        state.record.notes.push({ id: crypto.randomUUID(), chapter: state.chapter, ...selection, note });
        view.mark(state.record.notes.filter(item => item.chapter === state.chapter));
        frame.contentDocument.getSelection()?.removeAllRanges();
        $("selection_tools").hidden = true;
        save_record().catch(report);
    }

    const fields = [
        { key: "direction", label: "排版方向", options: [["original", "原書"], ["horizontal", "橫書"], ["vertical", "直書"]] },
        { key: "mode", label: "閱讀模式", options: [["page", "翻頁"], ["scroll", "捲動"]] },
        { key: "font", label: "字型", options: [["original", "原書"], ["serif", "明體"], ["sans", "黑體"], ["custom", "自訂字型"]] },
        { key: "size", label: "字級", min: 0, max: 44, step: 2, original: 0, unit: "px" },
        { key: "line_height", label: "行距", min: 0, max: 3, step: 0.1, original: 0 },
        { key: "paragraph_spacing", label: "段距", min: -1, max: 3, step: 0.25, original: -1, unit: "em" },
        { key: "letter_spacing", label: "字距", min: 0, max: 0.3, step: 0.025, original: 0, unit: "em" },
        { key: "margin", label: "頁面邊距", min: 8, max: 56, step: 4, unit: "px" },
        { key: "align", label: "對齊", options: [["original", "原書"], ["start", "起始側"], ["left", "靠左"], ["justify", "左右對齊"]] },
        { key: "background", label: "閱讀背景", options: [["original", "原書"], ["white", "白色"], ["warm", "暖色"], ["dark", "深色"], ["custom", "自訂"]] },
        { key: "custom_background", label: "自訂背景", color: true }
    ];

    async function apply_setting(key, value) {
        await guarded(async () => {
            const position = location_snapshot();
            state.settings[key] = value;
            await render_chapter(state.chapter, position);
            await save_record();
        });
    }

    function render_settings() {
        const container = $("setting_fields");
        container.replaceChildren();
        for (const field of fields) {
            const label = document.createElement("label");
            const title = document.createElement("span");
            title.textContent = field.label;
            label.append(title);
            const input = document.createElement(field.options ? "select" : "input");
            input.id = `setting_${field.key}`;
            input.className = "book_input";
            if (field.options) {
                for (const [value, name] of field.options) {
                    const option = document.createElement("option");
                    option.value = value;
                    option.textContent = name;
                    input.append(option);
                }
            } else if (field.color) {
                input.type = "color";
            } else {
                input.type = "range";
                input.min = field.min;
                input.max = field.max;
                input.step = field.step;
            }
            input.value = state.settings[field.key];
            input.disabled = view.fixed && field.key !== "mode";
            label.append(input);
            if (!field.options && !field.color) {
                const output = document.createElement("output");
                const update = () => {
                    output.textContent = Number(input.value) === field.original ? "原書" : `${input.value}${field.unit || ""}`;
                };
                input.addEventListener("input", update);
                update();
                label.append(output);
            }
            input.addEventListener("change", () => apply_setting(field.key, input.type === "range" ? Number(input.value) : input.value));
            container.append(label);
        }
    }

    function toggle_fullscreen(force) {
        const reading = $("reading_view");
        const active = force ?? !reading.classList.contains("is_fullscreen");
        reading.classList.toggle("is_fullscreen", active);
        document.body.classList.toggle("reader_fullscreen", active);
        $("fullscreen_button").textContent = active ? "退出全螢幕" : "全螢幕";
    }

    $("import_books").addEventListener("change", event => {
        const files = Array.from(event.target.files);
        event.target.value = "";
        if (files.length) {
            guarded(() => import_books(files));
        }
    });
    $("library_button").addEventListener("click", () => guarded(show_library));
    $("library_search").addEventListener("input", render_library);
    $("library_sort").addEventListener("change", render_library);
    $("left_page").addEventListener("click", () => move(view.rtl ? 1 : -1));
    $("right_page").addEventListener("click", () => move(view.rtl ? -1 : 1));
    $("toc_button").addEventListener("click", () => open_sidebar("toc"));
    $("bookmark_button").addEventListener("click", add_bookmark);
    $("fullscreen_button").addEventListener("click", () => toggle_fullscreen());
    $("settings_button").addEventListener("click", () => {
        render_settings();
        $("reader_settings").showModal();
    });
    for (const tab of document.querySelectorAll("[data-panel]")) {
        tab.addEventListener("click", () => open_sidebar(tab.dataset.panel));
    }
    for (const close of document.querySelectorAll("[data-close]")) {
        close.addEventListener("click", () => $(close.dataset.close).close());
    }
    for (const dialog of document.querySelectorAll("dialog")) {
        dialog.addEventListener("click", event => {
            if (event.target === dialog) {
                const bounds = dialog.getBoundingClientRect();
                if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) {
                    dialog.close();
                }
            }
        });
    }
    // 點擊操作時保留 iframe 選取範圍，避免焦點切換先清除選字。
    for (const id of ["highlight_button", "note_button"]) {
        $(id).addEventListener("pointerdown", event => event.preventDefault());
    }
    $("highlight_button").addEventListener("click", () => save_annotation(state.selection));
    $("note_button").addEventListener("click", () => {
        if (state.selection) {
            state.note_selection = { ...state.selection };
            $("note_quote").textContent = state.selection.quote;
            $("note_text").value = "";
            $("note_dialog").showModal();
        }
    });
    $("save_note").addEventListener("click", () => {
        save_annotation(state.note_selection, $("note_text").value.trim());
        state.note_selection = null;
        $("note_dialog").close();
    });
    $("custom_font").addEventListener("change", event => {
        const file = event.target.files[0];
        event.target.value = "";
        if (file) {
            guarded(async () => {
                const position = location_snapshot();
                state.settings.font_file = file;
                state.settings.font = "custom";
                await render_chapter(state.chapter, position);
                render_settings();
                await save_record();
            });
        }
    });
    $("reset_settings").addEventListener("click", () => guarded(async () => {
        const position = location_snapshot();
        state.settings = { ...defaults };
        await render_chapter(state.chapter, position);
        render_settings();
        await save_record();
    }));
    $("save_defaults").addEventListener("click", () => guarded(async () => {
        state.global_settings = { ...state.settings };
        await ReaderStorage.put_setting("defaults", state.global_settings);
        $("reader_settings").close();
    }));

    let previous_size = "";
    new ResizeObserver(() => {
        const size = `${frame.clientWidth}:${frame.clientHeight}`;
        if (size === previous_size) {
            return;
        }
        previous_size = size;
        if (!state.book || !view.root || state.busy || $("reading_view").hidden) {
            return;
        }
        const position = { ...state.record.position };
        clearTimeout(state.resize_timer);
        state.resize_timer = setTimeout(() => guarded(() => render_chapter(state.chapter, position)), 180);
    }).observe(frame);

    // 離開站內分頁前先落盤；不把 EPUB 或閱讀內容放進 URL。
    document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "hidden") {
            save_record().catch(report);
        }
    });
    document.addEventListener("click", event => {
        const link = event.target.closest("#book_nav a, #book_home_link, #reader_versions a");
        if (!link || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || !state.record) {
            return;
        }
        event.preventDefault();
        save_record().then(() => { location.href = link.href; }).catch(report);
    });

    async function initialize() {
        const versions = window.SlowlyBookData.reader_versions.versions;
        if (versions.length > 1) {
            const nav = $("reader_versions");
            nav.hidden = false;
            for (const version of versions) {
                const anchor = document.createElement("a");
                anchor.className = "book_button";
                anchor.textContent = version.title;
                anchor.href = new URL(`../../${version.page}`, location.href);
                if (version.id === "v1") {
                    anchor.setAttribute("aria-current", "page");
                }
                nav.append(anchor);
            }
        }
        state.global_settings = { ...defaults, ...await ReaderStorage.get_setting("defaults") };
        await refresh_library();
        const last = await ReaderStorage.get_setting("last_book");
        if (last) {
            await open_book(last);
        }
    }

    guarded(initialize);
})();
