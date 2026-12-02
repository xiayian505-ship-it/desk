/*
 * Mobile-first authoring interface.
 *
 * Source paragraphs are stored as plain text. Imported whitespace is never
 * silently reformatted in the project; EPUB-only layout choices are applied
 * when generating the book file.
 */
(function () {
    "use strict";

    const storage = window.SlowProjectStorage;
    const text_import = window.SlowTextImport;
    const epub = window.SlowEpub;
    const illustrations = window.SlowIllustrations;
    const get_element = (id) => document.getElementById(id);

    let current_book = null;
    let active_section_id = null;
    let editor_draft = null;
    let editor_is_new = false;
    let editor_pending_split = null;
    let save_timer = null;
    let preview_timer = null;
    let notification_timer = null;
    let save_queue = Promise.resolve();
    let revision = 0;
    let importing_txt_files = false;
    let importing_cover = false;
    let txt_selection_revision = 0;
    let preview_blob = null;
    let selected_sections = new Set();
    let expanded_parent_id = null;
    let batch_mode = false;
    let book_dirty = false;
    let draft_saved = false;
    let book_transaction_busy = false;
    let committed_book = null;
    let selected_categories = new Set();
    let home_render_version = 0;
    let settings = { categories: [], templates: [], preferences: {}, assets: [] };
    let settings_queue = Promise.resolve();

    function save_settings() {
        const snapshot = structuredClone(settings);
        settings_queue = settings_queue.catch(() => undefined).then(() => storage.save_settings(snapshot));
        settings_queue.catch((error) => {
            console.error(error);
            notify("設定儲存失敗，請匯出全庫備份");
        });
        return settings_queue;
    }

    function create_id() {
        if (window.crypto && typeof window.crypto.randomUUID === "function") {
            return window.crypto.randomUUID();
        }

        // Some non-HTTPS browsers omit randomUUID. Keep valid UUID syntax
        // for the EPUB metadata identifier even in those environments.
        const bytes = new Uint8Array(16);

        if (window.crypto && typeof window.crypto.getRandomValues === "function") {
            window.crypto.getRandomValues(bytes);
        } else {
            for (let index = 0; index < bytes.length; index += 1) {
                bytes[index] = Math.floor(Math.random() * 256);
            }
        }

        bytes[6] = (bytes[6] & 0x0F) | 0x40;
        bytes[8] = (bytes[8] & 0x3F) | 0x80;
        const characters = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

        return [
            characters.slice(0, 8),
            characters.slice(8, 12),
            characters.slice(12, 16),
            characters.slice(16, 20),
            characters.slice(20)
        ].join("-");
    }

    function create_format() {
        return {
            indent: "preserve",
            align: "left",
            line_height: "1.8",
            gap: "0"
        };
    }

    function create_section(title, type, body = "") {
        return {
            id: create_id(),
            title,
            type,
            body,
            parent_id: null,
            include_toc: true,
            format: { ...(current_book?.default_format || create_format()) },
            images: [],
            notes: []
        };
    }

    function create_book() {
        const timestamp = new Date().toISOString();

        return {
            id: create_id(),
            title: "未命名書籍",
            author: "",
            language: "zh-TW",
            publisher: "",
            description: "",
            rights: "",
            cover: null,
            direction: "horizontal",
            category_ids: [],
            pinned: false,
            archived: false,
            snapshots: [],
            default_format: create_format(),
            generate_toc_page: false,
            toc_style: epub.toc_default_style(),
            sections: [],
            created_at: timestamp,
            updated_at: timestamp
        };
    }

    function normalize_book(book) {
        const normalized = {
            ...create_book(),
            ...book
        };

        normalized.id = String(book.id || create_id());
        normalized.title = String(book.title ?? "未命名書籍");
        normalized.author = String(book.author ?? "");
        normalized.language = String(book.language ?? "zh-TW");
        normalized.publisher = String(book.publisher ?? "");
        normalized.description = String(book.description ?? "");
        normalized.rights = String(book.rights ?? "");
        normalized.generate_toc_page = book.generate_toc_page === true;
        normalized.toc_style = epub.normalize_toc_style(book.toc_style);
        normalized.direction = book.direction === "vertical" ? "vertical" : "horizontal";
        normalized.category_ids = Array.isArray(book.category_ids) ? book.category_ids : [];
        normalized.snapshots = Array.isArray(book.snapshots) ? book.snapshots : [];
        normalized.default_format = epub.sanitize_format(book.default_format);
        normalized.sections = Array.isArray(book.sections)
            ? book.sections.map((section) => ({
                id: String(section.id || create_id()),
                title: String(section.title ?? "未命名頁面"),
                type: ["chapter", "page", "group"].includes(section.type) ? section.type : "chapter",
                body: String(section.body ?? ""),
                parent_id: section.parent_id ? String(section.parent_id) : null,
                include_toc: section.include_toc !== false,
                format: epub.sanitize_format(section.format),
                notes: Array.isArray(section.notes) ? section.notes : [],
                images: Array.isArray(section.images)
                    ? section.images.map(illustrations.normalize_image)
                    : []
            }))
            : [];

        // v1.4 projects did not have parent_id; they remain top-level.
        // Invalid, nested and self-referencing parents are promoted to top-level.
        const roots = new Map(normalized.sections
            .filter((section) => !section.parent_id)
            .map((section) => [section.id, section]));

        for (const section of normalized.sections) {
            if (!roots.has(section.parent_id) || section.id === section.parent_id || section.type === "group") {
                section.parent_id = null;
            }

            if (section.type === "group") {
                section.include_toc = true;
                section.body = "";
                section.images = [];
                section.notes = [];
            }
        }

        normalized.sections = arrange_sections(normalized.sections);

        if (!normalized.cover || typeof normalized.cover.data_url !== "string") {
            normalized.cover = null;
        }

        return normalized;
    }

    function arrange_sections(sections) {
        // Keep each parent immediately before its children in reading order.
        // This avoids a child appearing elsewhere in the EPUB spine after an
        // import, a parent change or loading an older project backup.
        const arranged = [];

        for (const section of sections) {
            if (section.parent_id) {
                continue;
            }

            arranged.push(section);
            arranged.push(...sections.filter((child) => child.parent_id === section.id));
        }

        return arranged;
    }

    function section_has_children(section_id) {
        return current_book.sections.some((section) => section.parent_id === section_id);
    }

    function get_active_section() {
        return editor_draft && editor_draft.id === active_section_id ? editor_draft : null;
    }

    function show_view(view_id) {
        for (const view of document.querySelectorAll("#epub_app > .view")) {
            view.hidden = view.id !== view_id;
        }

        window.scrollTo({ top: 0, behavior: "auto" });
    }

    function notify(message) {
        const notice = get_element("notification");
        notice.textContent = message;
        notice.hidden = false;
        clearTimeout(notification_timer);
        notification_timer = setTimeout(() => { notice.hidden = true; }, 4000);
    }

    function set_save_status(message) {
        get_element("save_status").textContent = message;
    }

    function refresh_save_status() {
        set_save_status(book_dirty ? (draft_saved ? "已暫存（未正式存檔）" : "尚未暫存") : "已存檔");
    }

    function schedule_save() {
        if (!current_book) {
            return;
        }

        preview_blob = null;
        book_dirty = true;
        draft_saved = false;
        revision += 1;
        current_book.updated_at = new Date().toISOString();
        refresh_save_status();
        clearTimeout(save_timer);
        save_timer = setTimeout(() => {
            save_timer = null;
            enqueue_save().catch(() => undefined);
        }, 550);
    }

    function enqueue_save() {
        if (!current_book || !book_dirty) {
            return save_queue;
        }

        // Save only to drafts. The books store remains the cancellation baseline.
        const draft = structuredClone({
            id: current_book.id,
            book: current_book,
            editor: editor_draft ? {
                section: editor_draft,
                is_new: editor_is_new,
                pending_split: editor_pending_split
            } : null
        });
        const saved_revision = revision;
        save_queue = save_queue.catch(() => undefined).then(async () => {
            try {
                await storage.save_draft(draft);
                if (current_book?.id === draft.id && revision === saved_revision) {
                    draft_saved = true;
                    refresh_save_status();
                    if (editor_draft) {
                        get_element("editor_save_status").textContent = "已暫存章節草稿";
                    }
                }
            } catch (error) {
                console.error("暫存專案失敗：", error);
                if (current_book?.id === draft.id && revision === saved_revision) {
                    draft_saved = false;
                    set_save_status("暫存失敗");
                    if (editor_draft) {
                        get_element("editor_save_status").textContent = "章節暫存失敗";
                    }
                }
                notify("本機暫存失敗，請重試或下載專案備份。");
                throw error;
            }
        });
        return save_queue;
    }

    async function flush_save() {
        clearTimeout(save_timer);
        save_timer = null;
        if (book_dirty && !draft_saved) {
            await enqueue_save();
        } else {
            await save_queue.catch(() => undefined);
        }
    }

    // Freeze editing while a commit/discard/leave transaction drains queued writes.
    async function with_book_transaction(callback) {
        if (book_transaction_busy || !current_book) {
            return;
        }
        book_transaction_busy = true;
        get_element("book_view").inert = true;
        try {
            await callback();
        } catch (error) {
            console.error(error);
            notify(`操作失敗：${error.message || error}`);
        } finally {
            book_transaction_busy = false;
            get_element("book_view").inert = false;
        }
    }

    function commit_current_book() {
        return with_book_transaction(async () => {
            if (!book_dirty) {
                return;
            }
            if (importing_txt_files || importing_cover) {
                throw new Error("請先完成檔案匯入");
            }
            clearTimeout(save_timer);
            save_timer = null;
            await save_queue.catch(() => undefined);
            const snapshot = structuredClone(current_book);
            try {
                await storage.commit_book(snapshot);
            } catch (error) {
                // A failed commit must not discard a change made before the debounce fired.
                if (!draft_saved) await enqueue_save().catch(() => undefined);
                throw error;
            }
            committed_book = snapshot;
            book_dirty = false;
            draft_saved = false;
            refresh_save_status();
            notify("已存檔");
        });
    }

    function cancel_current_book() {
        return with_book_transaction(async () => {
            if (!book_dirty || !confirm("捨棄本次全書修改，恢復上次正式存檔？")) {
                return;
            }
            clearTimeout(save_timer);
            save_timer = null;
            await save_queue.catch(() => undefined);
            try {
                await storage.delete_draft(current_book.id);
            } catch (error) {
                if (!draft_saved) await enqueue_save().catch(() => undefined);
                throw error;
            }
            current_book = structuredClone(committed_book);
            revision += 1;
            book_dirty = false;
            draft_saved = false;
            preview_blob = null;
            expanded_parent_id = null;
            batch_mode = false;
            selected_sections.clear();
            get_element("section_search").value = "";
            reset_book_inputs();
            render_book();
            notify("已恢復上次正式存檔");
        });
    }

    function reset_book_inputs() {
        for (const id of ["import_text", "txt_file_input", "cover_file_input", "search_text", "replace_text"]) {
            get_element(id).value = "";
        }
        txt_selection_revision += 1;
        reset_txt_selection_status();
        get_element("search_results").replaceChildren();
    }

    function create_button(label, action, id, class_name = "button-outline") {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = label;
        button.className = class_name;
        button.dataset.action = action;
        button.dataset.id = id;
        return button;
    }

    function create_text_element(tag_name, text, class_name = "") {
        const element = document.createElement(tag_name);
        element.textContent = text;
        element.className = class_name;
        return element;
    }

    function get_character_count(text) {
        // Image anchors are editor controls, not characters of the novel.
        return illustrations.count_visible_characters(String(text || "").replace(/\[\[slow_note:[0-9a-f-]{36}\]\]/gi, ""));
    }

    async function render_home() {
        const version = ++home_render_version;
        const books = await storage.get_all_books();
        const drafts = await storage.get_all_drafts();
        const draft_ids = new Set(drafts.map((draft) => draft.id));
        if (version !== home_render_version) return;
        const list = get_element("books_list");
        list.replaceChildren();
        const search = get_element("book_search").value.trim().toLowerCase();
        const sort = get_element("book_sort").value;
        const filter = get_element("book_filter").value;
        const shelf = get_element("book_mode").value === "shelf";
        list.classList.toggle("shelf", shelf);
        const matching = books.filter((book) =>
            String(book.title).toLowerCase().includes(search) &&
            (filter === "all" || (filter === "archived" ? book.archived : !book.archived)) &&
            (filter !== "pinned" || book.pinned) &&
            [...selected_categories].every((id) => (book.category_ids || []).includes(id))
        );
        matching.sort((first, second) => Number(Boolean(second.pinned)) - Number(Boolean(first.pinned)) ||
            (sort === "title" ? String(first.title).localeCompare(String(second.title), "zh-TW") :
                String(second[sort] || "").localeCompare(String(first[sort] || ""))));
        get_element("home_empty").hidden = matching.length > 0;
        for (const book of matching) {
            const row = create_text_element("div", "", "list-row");
            const main = create_text_element("div", "", "row-main");
            if (shelf) {
                const cover = book.cover?.data_url ? document.createElement("img") : create_text_element("div", book.title);
                cover.className = "shelf-cover";
                if (cover.tagName === "IMG") {
                    cover.src = book.cover.data_url;
                    cover.alt = book.title;
                    cover.loading = "lazy";
                }
                main.append(cover);
            }
            main.append(create_text_element("strong", `${book.pinned ? "★ " : ""}${book.title || "未命名書籍"}`));
            if (draft_ids.has(book.id)) {
                main.append(create_text_element("span", "有未存檔草稿", "muted"));
            }
            const actions = create_text_element("div", "", "row-actions");
            actions.append(create_button("開啟", "open-book", book.id, ""), create_button("⋯", "manage-book", book.id));
            row.append(main, actions);
            list.append(row);
        }
        render_categories();
        const bytes = new Blob([JSON.stringify(books), JSON.stringify(drafts), JSON.stringify(settings)]).size;
        get_element("library_size").textContent = `${matching.length} / ${books.length} 本 · 約 ${(bytes / 1048576).toFixed(2)} MB`;
    }

    function render_book() {
        if (!current_book) {
            return;
        }

        get_element("book_heading").textContent = current_book.title || "未命名書籍";
        get_element("book_title").value = current_book.title;
        get_element("book_author").value = current_book.author;
        get_element("book_language").value = current_book.language;
        get_element("book_publisher").value = current_book.publisher;
        get_element("book_description").value = current_book.description;
        get_element("book_rights").value = current_book.rights;
        for (const key of ["subtitle", "series", "series_order", "isbn", "edition", "publication_date", "private_note", "direction"]) {
            get_element(`book_${key}`).value = current_book[key] || "";
        }
        get_element("generate_toc_page").checked = current_book.generate_toc_page;
        render_toc_settings();
        render_cover();
        render_sections();
        refresh_save_status();
        show_view("book_view");
    }

    const toc_control_fields = {
        toc_color: "color",
        toc_heading_size: "heading_size",
        toc_link_size: "link_size",
        toc_line_height: "line_height",
        toc_item_gap: "item_gap",
        toc_indent: "indent",
        toc_align: "align",
        toc_underline: "underline",
        toc_custom_css: "custom_css"
    };

    function render_toc_settings() {
        const style = current_book.toc_style;

        for (const [control_id, key] of Object.entries(toc_control_fields)) {
            const control = get_element(control_id);

            if (control.type === "checkbox") {
                control.checked = style[key];
            } else {
                control.value = style[key];
            }
        }

        render_toc_preview();
    }

    function render_toc_preview() {
        if (!current_book) {
            return;
        }

        const error_message = get_element("toc_css_error");
        const host = get_element("toc_preview");
        const shadow = host.shadowRoot || host.attachShadow({ mode: "open" });
        const fragment = document.createDocumentFragment();
        const style_element = document.createElement("style");

        try {
            // Same CSS text is exported to OEBPS/styles/toc.css. Shadow DOM
            // confines user-authored selectors to this preview on the site.
            style_element.textContent = `:host { display: block; }
` +
                epub.build_toc_css(current_book.toc_style);
            error_message.hidden = true;
            error_message.textContent = "";
        } catch (error) {
            error_message.textContent = `CSS 設定有問題：${error.message}`;
            error_message.hidden = false;
            style_element.textContent = epub.build_toc_css(epub.toc_default_style());
        }

        const nav = document.createElement("nav");
        nav.id = "toc";
        const title = create_text_element("h1", "目錄");
        const list = document.createElement("ol");
        const sections = epub.get_toc_tree(current_book.sections);
        const real_sections = current_book.sections.filter((section) => section.type !== "group");

        function create_toc_preview_item(node) {
            const item = document.createElement("li");
            const section = node.section;
            const title = section.title || "未命名頁面";

            if (section.type === "group") {
                item.append(create_text_element("span", title));
            } else {
                const link = document.createElement("a");
                const position = real_sections.findIndex((entry) => entry.id === section.id);
                link.textContent = title;
                link.href = `text/section-${String(position + 1).padStart(3, "0")}.xhtml`;
                link.dataset.target_title = title;
                item.append(link);
            }

            if (node.children.length) {
                const child_list = document.createElement("ol");

                for (const child of node.children) {
                    child_list.append(create_toc_preview_item(child));
                }

                item.append(child_list);
            }

            return item;
        }

        for (const node of sections) {
            list.append(create_toc_preview_item(node));
        }

        if (!sections.length) {
            list.append(create_text_element("li", "新增章節後，這裡會出現目錄。"));
        }

        nav.append(title, list);
        fragment.append(style_element, nav);
        shadow.replaceChildren(fragment);
    }

    function update_toc_style(control_id, control) {
        if (!current_book) {
            return;
        }

        const key = toc_control_fields[control_id];
        const numeric_keys = ["heading_size", "link_size", "line_height", "item_gap", "indent"];
        let value = control.type === "checkbox" ? control.checked : control.value;

        if (numeric_keys.includes(key)) {
            const number = Number(value);
            const minimum = Number(control.min);
            const maximum = Number(control.max);

            // Number inputs are allowed to be briefly empty while typing.
            // Wait for a complete in-range number before persisting it.
            if (!value || !Number.isFinite(number) || number < minimum || number > maximum) {
                return;
            }

            value = number;
        }

        current_book.toc_style[key] = value;
        schedule_save();
        render_toc_preview();
    }

    function reset_toc_style() {
        if (!window.confirm("要恢復預設目錄樣式，並清除進階自訂 CSS 嗎？")) {
            return;
        }

        current_book.toc_style = epub.toc_default_style();
        render_toc_settings();
        schedule_save();
        notify("已恢復預設目錄樣式。");
    }

    function render_cover() {
        const preview = get_element("cover_preview");
        const remove_button = get_element("remove_cover_button");
        const data_url = current_book?.cover?.data_url;

        preview.hidden = !data_url;
        remove_button.hidden = !data_url;

        if (data_url) {
            preview.src = data_url;
        } else {
            preview.removeAttribute("src");
        }
    }

    function update_batch_controls() {
        const valid_ids = new Set(current_book.sections.map((section) => section.id));
        selected_sections = new Set([...selected_sections].filter((id) => valid_ids.has(id)));
        const button = get_element("batch_mode");
        button.textContent = batch_mode ? "結束批次管理" : "批次管理";
        button.setAttribute("aria-pressed", String(batch_mode));
        for (const id of ["batch_select", "batch_action", "batch_count"]) {
            get_element(id).hidden = !batch_mode;
        }
        get_element("batch_action").disabled = !selected_sections.size;
        get_element("batch_count").textContent = `已選 ${selected_sections.size} 項`;
    }

    function render_sections() {
        const list = get_element("sections_list");
        list.replaceChildren();
        const sections = current_book.sections;
        const query = get_element("section_search").value.trim().toLowerCase();
        const matches = (section) => section.title.toLowerCase().includes(query);
        const matching_parents = new Set(sections.filter((section) => section.parent_id && matches(section)).map((section) => section.parent_id));
        get_element("sections_empty").hidden = sections.length !== 0;
        const book_character_count = sections.reduce((total, section) =>
            total + get_character_count(section.body), 0
        );
        get_element("book_word_count").textContent = `${book_character_count.toLocaleString("zh-TW")} 字元`;
        update_batch_controls();

        for (const section of sections) {
            const is_child = Boolean(section.parent_id);
            const children = sections.filter((item) => item.parent_id === section.id);
            if (query) {
                // Search temporarily exposes matching children and their parents.
                if (!matches(section) && !matching_parents.has(section.id)) continue;
            } else if (is_child && section.parent_id !== expanded_parent_id) {
                continue;
            }
            const row = create_text_element("div", "", "list-row");
            row.dataset.sectionId = section.id;
            const main = create_text_element("div", "", "row-main");
            const heading = create_text_element("div", "", "section-title-line");
            if (batch_mode) {
                const select = document.createElement("input");
                select.type = "checkbox";
                select.className = "section-select";
                select.checked = selected_sections.has(section.id);
                select.setAttribute("aria-label", `選取 ${section.title}`);
                select.onchange = () => {
                    if (select.checked) selected_sections.add(section.id);
                    else selected_sections.delete(section.id);
                    update_batch_controls();
                };
                heading.append(select);
            }
            if (children.length && !query) {
                const expanded = expanded_parent_id === section.id;
                const toggle = create_button(`${expanded ? "▾" : "▸"} ${section.title || "未命名頁面"}`, "toggle-children", section.id, "section-toggle");
                toggle.setAttribute("aria-expanded", String(expanded));
                heading.append(toggle);
            } else {
                heading.append(create_text_element("strong", section.title || "未命名頁面"));
            }
            const siblings = sections.filter((item) => item.parent_id === section.parent_id);
            const sibling_index = siblings.findIndex((item) => item.id === section.id);
            if (is_child) row.classList.add("subsection-row");
            const type_label = section.type === "group" ? "目錄分類" : is_child ? "子節" : section.type === "page" ? "內頁" : "章節";
            let details = section.type === "group"
                ? `${type_label} · 不產生獨立正文頁`
                : `${type_label} · ${get_character_count(section.body).toLocaleString("zh-TW")} 字元 · ${(section.images || []).length} 張插圖 · ${section.include_toc ? "列入目錄" : "不列目錄"}`;
            if (children.length) details += ` · ${children.length} 個子節`;
            main.append(heading, create_text_element("span", details, "muted"));
            const actions = create_text_element("div", "", "row-actions");
            const up = create_button("↑", "move-up", section.id);
            const down = create_button("↓", "move-down", section.id);
            up.disabled = sibling_index === 0;
            down.disabled = sibling_index === siblings.length - 1;
            actions.append(create_button("編輯", "edit-section", section.id, ""));
            if (!is_child) actions.append(create_button("＋ 子節", "add-child", section.id));
            actions.append(up, down, create_button("刪除", "delete-section", section.id));
            row.append(main, actions);
            list.append(row);
        }
    }

    function render_editor() {
        const section = get_active_section();

        if (!section) {
            return;
        }

        get_element("section_title").value = section.title;
        get_element("section_body").value = section.body;
        get_element("section_in_toc").checked = section.include_toc;
        get_element("section_content_fields").hidden = section.type === "group";

        const parent_select = get_element("section_parent");
        parent_select.replaceChildren(new Option("最上層（章節／內頁）", ""));
        const has_children = section_has_children(section.id);

        // Two levels only; a parent with existing children cannot become a
        // child, or those grandchildren would disappear from the navigation.
        for (const possible_parent of current_book.sections) {
            if (possible_parent.id === section.id || possible_parent.parent_id) {
                continue;
            }

            parent_select.append(new Option(possible_parent.title || "未命名頁面", possible_parent.id));
        }

        parent_select.value = section.parent_id || "";
        parent_select.disabled = section.type === "group" || has_children;
        get_element("section_parent_hint").textContent = has_children ? "已有子節" : "";
        get_element("section_indent").value = section.format.indent;
        get_element("section_align").value = section.format.align;
        get_element("section_line_height").value = section.format.line_height;
        get_element("section_gap").value = section.format.gap;
        get_element("preview_details").open = false;
        get_element("illustration_details").open = false;
        get_element("illustration_file_input").value = "";
        get_element("illustration_position").value = "cursor";
        get_element("editor_save_status").textContent = "未修改";
        render_editor_count();
        render_illustrations();
        render_notes();
        show_view("editor_view");
    }

    function render_editor_count() {
        get_element("section_char_count").textContent =
            `${get_character_count(get_element("section_body").value).toLocaleString("zh-TW")} 字元`;
    }

    function create_illustration_field(title, image, field, type = "text") {
        const label = document.createElement("label");
        label.append(document.createTextNode(title));
        let control;

        if (type === "select") {
            control = document.createElement("select");

            for (const value of ["60", "80", "100"]) {
                const option = document.createElement("option");
                option.value = value;
                option.textContent = `${value}%`;
                control.append(option);
            }

            control.value = image.width;
        } else if (type === "checkbox") {
            control = document.createElement("input");
            control.type = "checkbox";
            control.checked = image.separate_page;
            label.className = "checkbox-line";
        } else {
            control = document.createElement("input");
            control.type = "text";
            control.value = image[field];
            control.maxLength = 500;
        }

        control.dataset.image_id = image.id;
        control.dataset.image_field = field;
        label.append(control);
        return label;
    }

    function render_illustrations() {
        const section = get_active_section();
        const host = get_element("illustrations_list");
        host.replaceChildren();

        if (!section || !section.images?.length) {
            host.append(create_text_element("p", "本章尚未插入圖片。", "hint"));
            return;
        }

        const located_ids = new Set(illustrations.find_marker_ids(section.body));

        for (const image of section.images) {
            const row = create_text_element("div", "", "illustration-row");
            const preview = document.createElement("img");
            preview.src = image.data_url;
            preview.alt = "圖片縮圖";
            preview.loading = "lazy";
            const info = create_text_element("div", "", "illustration-info");
            info.append(create_text_element("strong", image.name));

            if (!located_ids.has(image.id)) {
                info.append(create_text_element("p", "尚未放入正文：請重新插入，或移除圖片。", "hint"));
            }

            info.append(
                create_illustration_field("替代文字（裝飾圖可留空）", image, "alt"),
                create_illustration_field("圖說（可空）", image, "caption"),
                create_illustration_field("顯示寬度", image, "width", "select"),
                create_illustration_field("獨立一頁（閱讀器支援程度可能不同）", image, "separate_page", "checkbox")
            );

            const actions = create_text_element("div", "", "action-row");
            actions.append(
                create_button("定位標記", "locate-illustration", image.id),
                create_button("插入游標處", "reinsert-illustration", image.id),
                create_button("移除圖片", "remove-illustration", image.id)
            );
            if (image.handwriting) {
                const edit = create_button("重寫", "edit-handwriting", image.id);
                edit.onclick = () => window.SlowHandwriting.open((data) => {
                    Object.assign(image, data);
                    mark_editor_changed();
                    render_illustrations();
                    schedule_preview();
                }, image.handwriting);
                actions.append(edit);
            }
            const alignment = document.createElement("select");
            for (const [value, label] of [["left", "靠左"], ["center", "置中"], ["right", "靠右"]]) {
                alignment.append(new Option(label, value));
            }
            alignment.value = image.alignment || "center";
            alignment.onchange = () => { image.alignment = alignment.value; mark_editor_changed(); schedule_preview(); };
            info.append(alignment, actions);
            row.append(preview, info);
            host.append(row);
        }
    }

    function create_preview_illustration(image) {
        const figure = document.createElement("figure");
        figure.className = "book-illustration";
        figure.style.width = `${image.width}%`;
        figure.style.marginLeft = image.alignment === "left" ? "0" : "auto";
        figure.style.marginRight = image.alignment === "right" ? "0" : "auto";
        const picture = document.createElement("img");
        picture.src = image.data_url;
        picture.alt = image.alt;
        picture.loading = "lazy";
        figure.append(picture);

        if (image.caption) {
            figure.append(create_text_element("figcaption", image.caption));
        }

        return figure;
    }

    function render_preview() {
        if (!get_element("preview_details").open) {
            return;
        }

        const section = get_active_section();

        if (!section) {
            return;
        }

        const format = epub.sanitize_format(section.format);
        const preview = get_element("section_preview");
        const title = create_text_element("h4", section.title || "未命名頁面");
        const fragment = document.createDocumentFragment();
        const image_map = new Map((section.images || []).map((image) => [image.id, image]));
        const title_image = (section.images || []).find((image) => image.title_image);
        fragment.append(title_image ? create_preview_illustration(title_image) : title);
        preview.style.writingMode = current_book.direction === "vertical" ? "vertical-rl" : "horizontal-tb";
        preview.style.maxHeight = current_book.direction === "vertical" ? "60vh" : "";
        preview.style.overflow = "auto";
        preview.style.lineHeight = format.line_height;

        for (const line of text_import.normalize_newlines(section.body).split("\n")) {
            const image_id = illustrations.read_marker(line);

            if (image_id) {
                const image = image_map.get(image_id);
                if (image?.title_image) continue;
                fragment.append(image
                    ? create_preview_illustration(image)
                    : create_text_element("p", "〔找不到對應的插圖，請檢查標記〕", "hint")
                );
                continue;
            }

            const paragraph = document.createElement("p");
            paragraph.textContent = (epub.adjust_line_for_indent(line, format.indent) || "\u00A0").replace(/\[\[slow_note:([0-9a-f-]{36})\]\]/gi, (marker, id) => {
                const index = (section.notes || []).findIndex((note) => note.id === id);
                return index >= 0 ? `[${index + 1}]` : "〔腳註失聯〕";
            });
            paragraph.style.textIndent = format.indent === "css" && line.trim() ? "2em" : "0";
            paragraph.style.textAlign = format.align;
            paragraph.style.marginBottom = line.length ? `${format.gap}em` : "0";
            fragment.append(paragraph);
        }

        preview.replaceChildren(fragment);
    }

    async function add_illustration() {
        const section = get_active_section();
        const input = get_element("illustration_file_input");
        const file = input.files[0];

        if (!section || !file) {
            notify("請先選擇 JPG 或 PNG 圖片。");
            return;
        }

        const file_name = file.name.toLowerCase();
        const mime = file.type === "image/png" || file.type === "image/jpeg"
            ? file.type
            : /\.png$/i.test(file_name) ? "image/png"
                : /\.jpe?g$/i.test(file_name) ? "image/jpeg" : "";

        if (!mime) {
            notify("插圖僅支援 JPG 或 PNG。");
            return;
        }

        if (file.size > 8 * 1024 * 1024) {
            notify("圖片超過 8 MB，請先縮小後再插入。");
            return;
        }

        const button = get_element("add_illustration_button");
        button.disabled = true;

        try {
            const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
            const valid_png = mime === "image/png" &&
                [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => header[index] === value);
            const valid_jpeg = mime === "image/jpeg" &&
                header[0] === 0xFF && header[1] === 0xD8 && header[2] === 0xFF;

            if (!valid_png && !valid_jpeg) {
                throw new Error("檔案內容不是有效的 JPG 或 PNG。");
            }

            const data_url = await read_file_as_data_url(file);

            if (get_active_section() !== section) {
                throw new Error("章節已切換，請重新插入圖片。");
            }

            const image = illustrations.normalize_image({
                id: create_id(),
                name: file.name,
                data_url: data_url.replace(/^data:[^,]*,/i, `data:${mime};base64,`),
                alt: "",
                caption: "",
                width: "100",
                separate_page: false
            });
            const editor = get_element("section_body");
            const placement = illustrations.insert_marker(
                editor.value,
                image.id,
                get_element("illustration_position").value,
                editor.selectionStart
            );

            section.images.push(image);
            section.body = placement.body;
            editor.value = placement.body;
            editor.setSelectionRange(placement.marker_position, placement.marker_position);
            input.value = "";
            mark_editor_changed();
            render_editor_count();
            render_illustrations();
            schedule_preview();
            notify("圖片已插入；按下方「儲存」才會保留本次修改。");
        } catch (error) {
            console.error("插入圖片失敗：", error);
            notify(`無法插入圖片：${error.message}`);
        } finally {
            button.disabled = false;
        }
    }

    function update_illustration(event) {
        const control = event.target.closest("[data-image-field]");
        const section = get_active_section();

        if (!control || !section) {
            return;
        }

        const image = section.images.find((item) => item.id === control.dataset.image_id);

        if (!image) {
            return;
        }

        const field = control.dataset.image_field;
        image[field] = control.type === "checkbox" ? control.checked : control.value;
        mark_editor_changed();
        schedule_preview();
    }

    function handle_illustration_action(event) {
        const button = event.target.closest("button[data-action]");
        const section = get_active_section();

        if (!button || !section) {
            return;
        }

        const image = section.images.find((item) => item.id === button.dataset.id);

        if (!image) {
            return;
        }

        const editor = get_element("section_body");
        const marker = illustrations.create_marker(image.id);
        const marker_position = editor.value.indexOf(marker);

        if (button.dataset.action === "locate-illustration") {
            if (marker_position < 0) {
                notify("這張圖片尚未放入正文，請按「插入游標處」。");
                return;
            }

            editor.focus();
            editor.setSelectionRange(marker_position, marker_position + marker.length);
        } else if (button.dataset.action === "reinsert-illustration") {
            if (marker_position >= 0) {
                notify("這張圖片已有標記，請使用「定位標記」後移動該行。");
                return;
            }

            const placement = illustrations.insert_marker(editor.value, image.id, "cursor", editor.selectionStart);
            editor.value = placement.body;
            section.body = placement.body;
            mark_editor_changed();
            render_editor_count();
            render_illustrations();
            schedule_preview();
            notify("已將圖片放到正文游標所在行之後。");
        } else if (button.dataset.action === "remove-illustration") {
            if (!window.confirm(`確定移除「${image.name}」及正文中的插圖標記？`)) {
                return;
            }

            section.images = section.images.filter((item) => item.id !== image.id);
            section.body = illustrations.remove_marker(editor.value, image.id);
            editor.value = section.body;
            mark_editor_changed();
            render_editor_count();
            render_illustrations();
            schedule_preview();
        }
    }

    function schedule_preview() {
        clearTimeout(preview_timer);
        preview_timer = setTimeout(render_preview, 200);
    }

    async function open_book(book_id) {
        await flush_save();
        const book = await storage.get_book(book_id);
        if (!book) {
            notify("找不到這本書的資料。");
            return;
        }
        const draft = await storage.get_draft(book_id);
        committed_book = normalize_book(book);
        current_book = draft ? normalize_book(draft.book) : structuredClone(committed_book);
        // Library management is committed independently of the editing session.
        for (const key of ["pinned", "archived", "category_ids"]) {
            current_book[key] = structuredClone(committed_book[key]);
        }
        book_dirty = Boolean(draft);
        draft_saved = Boolean(draft);
        selected_sections.clear();
        expanded_parent_id = null;
        batch_mode = false;
        get_element("section_search").value = "";
        reset_book_inputs();
        active_section_id = null;
        editor_draft = null;
        editor_is_new = false;
        editor_pending_split = null;
        revision = 0;
        render_book();
        if (draft?.editor?.section) {
            editor_draft = structuredClone(draft.editor.section);
            active_section_id = editor_draft.id;
            editor_is_new = Boolean(draft.editor.is_new);
            editor_pending_split = draft.editor.pending_split || null;
            render_editor();
            get_element("editor_save_status").textContent = "已恢復章節草稿";
        } else if (draft) {
            notify("已恢復未正式存檔的草稿");
        }
    }

    async function go_home() {
        return with_book_transaction(async () => {
            if (book_dirty && !confirm("尚未正式存檔。保留暫存草稿並返回書籍列表？")) {
                return;
            }
            if (importing_txt_files || importing_cover) throw new Error("請先完成檔案匯入");
            await flush_save();
            current_book = null;
            committed_book = null;
            book_dirty = false;
            draft_saved = false;
            active_section_id = null;
            editor_draft = null;
            editor_pending_split = null;
            await render_home();
            show_view("home_view");
        });
    }

    async function go_book() {
        active_section_id = null;
        editor_draft = null;
        editor_is_new = false;
        editor_pending_split = null;
        schedule_save();
        render_book();
        try {
            await flush_save();
        } catch (error) {
            console.error(error);
        }
    }

    function open_editor(section_id, new_section = null) {
        const source = new_section || current_book.sections.find((item) => item.id === section_id);
        if (!source) {
            notify("找不到章節，請返回書籍列表再試一次。");
            return;
        }
        active_section_id = source.id;
        current_book.last_section = source.id;
        editor_draft = structuredClone(source);
        editor_is_new = Boolean(new_section);
        editor_pending_split = null;
        if (source.parent_id) expanded_parent_id = source.parent_id;
        schedule_save();
        render_editor();
    }

    function mark_editor_changed() {
        get_element("editor_save_status").textContent = "尚未套用章節修改";
        schedule_save();
    }

    async function save_editor() {
        if (!current_book || !editor_draft) {
            return;
        }

        const saved_section = editor_draft;
        const section_index = current_book.sections.findIndex((item) => item.id === saved_section.id);
        const previous_parent = section_index >= 0 ? current_book.sections[section_index].parent_id : null;

        if (saved_section.parent_id) {
            const parent = current_book.sections.find((entry) => entry.id === saved_section.parent_id);

            if (!parent || parent.parent_id || parent.id === saved_section.id || section_has_children(saved_section.id)) {
                notify("上層章節無效，或此章已有子節，無法儲存階層。");
                return;
            }
        }

        if (editor_is_new) {
            current_book.sections.push(saved_section);
        } else if (section_index >= 0) {
            current_book.sections[section_index] = saved_section;
        } else {
            notify("原章節已不存在，無法儲存修改。");
            return;
        }

        if (editor_pending_split) {
            const position = current_book.sections.findIndex((item) => item.id === saved_section.id);
            current_book.sections.splice(position + 1, 0, editor_pending_split);
        }

        if (saved_section.parent_id && saved_section.parent_id !== previous_parent) {
            // Move a newly assigned child to the end of its parent's group.
            current_book.sections = current_book.sections.filter((section) => section.id !== saved_section.id);
            const parent_index = current_book.sections.findIndex((section) => section.id === saved_section.parent_id);
            let insert_index = parent_index + 1;

            while (insert_index < current_book.sections.length &&
                current_book.sections[insert_index].parent_id === saved_section.parent_id) {
                insert_index += 1;
            }

            current_book.sections.splice(insert_index, 0, saved_section);
        }

        current_book.sections = arrange_sections(current_book.sections);
        if (saved_section.parent_id) expanded_parent_id = saved_section.parent_id;
        await go_book();
        notify("章節修改已套用至書籍草稿");
    }

    async function cancel_editor() {
        if (!editor_draft) {
            return;
        }

        // A newly added page is provisional too: Cancel leaves no empty page.
        await go_book();
        notify("已取消本次編輯，原內容沒有變動。");
    }

    function append_section(title, type, body = "") {
        const section = create_section(title, type, body);
        current_book.sections.push(section);
        schedule_save();
        render_sections();
        return section;
    }

    function handle_import(auto_detect) {
        const input = get_element("import_text");
        const raw_text = input.value;

        if (!raw_text.trim()) {
            notify("請先貼上文字或匯入 TXT。");
            return;
        }

        if (auto_detect) {
            const chapters = text_import.detect_chapters(raw_text);

            const new_sections = chapters.map((chapter) =>
                create_section(chapter.title, chapter.type, chapter.body)
            );
            current_book.sections.push(...new_sections);
            render_sections();
            notify(`已匯入 ${chapters.length} 個章節／內頁。`);
        } else {
            append_section("新增內頁", "page", text_import.normalize_newlines(raw_text));
            notify("已將文字原樣新增為內頁。");
        }

        input.value = "";
        get_element("txt_file_input").value = "";
        reset_txt_selection_status();
        get_element("import_details").open = false;
        schedule_save();
    }

    function manual_split() {
        const section = get_active_section();

        if (!section) {
            return;
        }

        if (editor_pending_split) {
            notify("本章已有一處待儲存的分章，請先按儲存再繼續。");
            return;
        }

        const editor = get_element("section_body");
        const body = editor.value;
        const cursor = editor.selectionStart;
        const line_start = body.lastIndexOf("\n", Math.max(0, cursor - 1)) + 1;
        const next_newline = body.indexOf("\n", cursor);
        const line_end = next_newline < 0 ? body.length : next_newline;
        const title = body.slice(line_start, line_end).trim();

        if (!title) {
            notify("請把游標放在有章節標題的那一行。");
            return;
        }

        if (title.length > 200) {
            notify("這一行太長了，不像章節名稱。請先換行。");
            return;
        }

        const first_part = body.slice(0, line_start);
        const remaining_part = next_newline < 0 ? "" : body.slice(line_end + 1);

        if (!first_part.trim()) {
            section.title = title;
            section.body = remaining_part;
            get_element("section_title").value = title;
            editor.value = remaining_part;
            render_editor_count();
            schedule_preview();
            mark_editor_changed();
            notify("已將第一行設為章節標題；按儲存才會套用。");
            return;
        }

        section.body = first_part;
        editor.value = first_part;
        editor_pending_split = create_section(title, "chapter", remaining_part);
        editor_pending_split.parent_id = section.parent_id;
        const moved_image_ids = new Set(illustrations.find_marker_ids(remaining_part));
        editor_pending_split.images = section.images.filter((image) => moved_image_ids.has(image.id));
        editor_pending_split.notes = (section.notes || []).filter((note) => remaining_part.includes(`[[slow_note:${note.id}]]`));
        section.notes = (section.notes || []).filter((note) => !remaining_part.includes(`[[slow_note:${note.id}]]`));
        section.images = section.images.filter((image) => !moved_image_ids.has(image.id));
        render_editor_count();
        render_illustrations();
        schedule_preview();
        mark_editor_changed();
        notify("已準備拆成兩章；按儲存會新增，按取消則不變動。");
    }

    function move_section(section_id, delta) {
        const sections = current_book.sections;
        const target = sections.find((section) => section.id === section_id);

        if (!target) {
            return;
        }

        if (target.parent_id) {
            // Child sections can only move within their own parent's group.
            const siblings = sections.filter((section) => section.parent_id === target.parent_id);
            const current_index = siblings.findIndex((section) => section.id === section_id);
            const other = siblings[current_index + delta];

            if (!other) {
                return;
            }

            const first_position = sections.findIndex((section) => section.id === section_id);
            const second_position = sections.findIndex((section) => section.id === other.id);
            [sections[first_position], sections[second_position]] = [sections[second_position], sections[first_position]];
        } else {
            // Move the entire parent-and-children block, not just its title.
            const roots = sections.filter((section) => !section.parent_id);
            const root_index = roots.findIndex((section) => section.id === section_id);
            const other = roots[root_index + delta];

            if (!other) {
                return;
            }

            const blocks = roots.map((root) => [
                root,
                ...sections.filter((section) => section.parent_id === root.id)
            ]);
            [blocks[root_index], blocks[root_index + delta]] = [blocks[root_index + delta], blocks[root_index]];
            current_book.sections = blocks.flat();
        }

        schedule_save();
        render_sections();
        render_toc_preview();
    }

    function delete_section(section_id) {
        const section = current_book.sections.find((item) => item.id === section_id);

        if (!section) {
            return;
        }

        const has_children = section_has_children(section_id);
        const message = has_children
            ? `確定刪除「${section.title}」？它的子節會保留並提升為最上層，此操作不能復原。`
            : `確定刪除「${section.title}」及其全部內文？此操作不能復原。`;

        if (!window.confirm(message)) {
            return;
        }

        if (confirm("先建立還原點？")) create_snapshot();
        // Do not silently delete children's manuscripts with their parent.
        for (const child of current_book.sections) {
            if (child.parent_id === section_id) {
                child.parent_id = null;
            }
        }

        current_book.sections = current_book.sections.filter((item) => item.id !== section_id);
        schedule_save();
        render_sections();
        render_toc_preview();
        notify(has_children ? "已刪除上層項目；子節已保留。" : "已刪除章節。請記得另外備份重要原稿。");
    }

    function count_occurrences(content, needle) {
        return needle ? content.split(needle).length - 1 : 0;
    }

    function search_book() {
        const needle = get_element("search_text").value;
        const results = get_element("search_results");
        results.replaceChildren();

        if (!needle) {
            notify("請輸入要尋找的文字。");
            return;
        }

        let total = 0;
        const found = [];

        for (const section of current_book.sections) {
            const count = count_occurrences(section.body, needle);

            if (count) {
                total += count;
                found.push({ section, count });
            }
        }

        results.append(create_text_element("p", `全文找到 ${total} 處。`));

        for (const item of found) {
            const row = create_text_element("div", "", "list-row");
            row.append(
                create_text_element("span", `${item.section.title}（${item.count} 處）`),
                create_button("前往", "search-section", item.section.id)
            );
            results.append(row);
        }
    }

    function replace_all() {
        const needle = get_element("search_text").value;
        const replacement = get_element("replace_text").value;

        if (!needle) {
            notify("請先輸入要尋找的文字。");
            return;
        }

        let total = 0;

        for (const section of current_book.sections) {
            total += count_occurrences(section.body, needle);
        }

        if (!total) {
            notify("沒有找到符合的文字。");
            return;
        }

        if (current_book.sections.some((section) => (section.images || []).some((image) =>
            illustrations.create_marker(image.id).includes(needle)
        ))) {
            notify("搜尋字詞包含插圖定位標記，為避免圖片失聯，請改用章節編輯器處理。");
            return;
        }

        if (!window.confirm(`即將在整本書取代 ${total} 處文字，確定繼續？`)) {
            return;
        }

        if (current_book.sections.some((section) => (section.notes || []).some((note) => `[[slow_note:${note.id}]]`.includes(needle)))) {
            notify("不可取代腳註定位標記");
            return;
        }
        if (confirm("先建立還原點？")) create_snapshot();
        for (const section of current_book.sections) {
            section.body = section.body.split(needle).join(replacement);
        }

        schedule_save();
        render_sections();
        search_book();
        notify(`已取代 ${total} 處文字。`);
    }

    function reset_txt_selection_status() {
        get_element("txt_selection_status").textContent =
            "尚未選取 TXT";
    }

    async function decode_txt_file(file, encoding) {
        if (!/\.txt$/iu.test(file.name)) {
            throw new Error(`「${file.name}」不是 TXT 檔案。`);
        }

        // Fail explicitly on an encoding mismatch instead of silently
        // replacing broken characters throughout a novel's manuscript.
        const decoder = new TextDecoder(encoding, { fatal: true });
        const raw_data = await file.arrayBuffer();
        return decoder.decode(raw_data).replace(/^\uFEFF/u, "");
    }

    async function read_txt_file() {
        const files = Array.from(get_element("txt_file_input").files);
        const selected_revision = ++txt_selection_revision;

        if (!files.length) {
            reset_txt_selection_status();
            return;
        }

        if (files.length > 1) {
            get_element("txt_selection_status").textContent =
                `已選取 ${files.length} 個 TXT。按「批次匯入」會各建一章，不會覆蓋下方貼上的文字。`;
            return;
        }

        try {
            const file = files[0];
            const encoding = get_element("txt_encoding").value;
            const decoded_text = await decode_txt_file(file, encoding);

            // Keep the original one-file workflow: preview in the textarea
            // and choose whether to auto-split. Multi-file selection never
            // silently replaces the pasted text in that textarea.
            if (selected_revision !== txt_selection_revision) {
                return;
            }

            get_element("import_text").value = decoded_text;
            get_element("txt_selection_status").textContent =
                `已讀取「${file.name}」。可用下方文字匯入，或直接按「批次匯入」以檔名建立一章。`;
        } catch (error) {
            console.error("讀取 TXT 失敗：", error);
            get_element("txt_selection_status").textContent = "TXT 讀取失敗，請檢查編碼與檔案。";
            notify(`無法讀取 TXT：${error.message}`);
        }
    }

    async function batch_import_txt_files() {
        if (!current_book || importing_txt_files) {
            return;
        }

        const input = get_element("txt_file_input");
        const selected_files = Array.from(input.files);

        if (!selected_files.length) {
            notify("請先選擇一個或多個 TXT 檔案。");
            return;
        }

        const target_book = current_book;
        const encoding = get_element("txt_encoding").value;
        const sorted_files = text_import.sort_files_by_name(selected_files);
        const button = get_element("batch_import_button");
        importing_txt_files = true;
        button.disabled = true;

        try {
            const imported_sections = [];

            // Read all files before changing the book. If one fails, none
            // are added: there is no accidental half-import or missing chapter.
            for (const file of sorted_files) {
                const body = await decode_txt_file(file, encoding);
                imported_sections.push(create_section(
                    text_import.filename_to_chapter_title(file.name),
                    "chapter",
                    body
                ));
            }

            if (current_book !== target_book || book_transaction_busy) {
                throw new Error("書籍已切換，請重新選擇要匯入的檔案。");
            }

            current_book.sections.push(...imported_sections);
            schedule_save();
            render_sections();
            render_toc_preview();
            input.value = "";
            txt_selection_revision += 1;
            reset_txt_selection_status();
            notify(`已依檔名順序新增 ${imported_sections.length} 個章節。`);
        } catch (error) {
            console.error("批次匯入 TXT 失敗：", error);
            notify(`批次匯入失敗，原章節未變動：${error.message}`);
        } finally {
            importing_txt_files = false;
            button.disabled = false;
        }
    }

    function read_file_as_data_url(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(file);
        });
    }

    async function change_cover() {
        const target_book = current_book;
        const file = get_element("cover_file_input").files[0];

        if (!file || importing_cover) {
            return;
        }

        if (!["image/jpeg", "image/png"].includes(file.type)) {
            notify("封面僅支援 JPG 或 PNG。");
            return;
        }

        if (file.size > 8 * 1024 * 1024) {
            notify("封面超過 8 MB，請先縮小圖片再匯入。");
            return;
        }

        importing_cover = true;
        try {
            const data_url = await read_file_as_data_url(file);
            if (current_book !== target_book || book_transaction_busy) return;
            current_book.cover = { name: file.name, data_url };
            schedule_save();
            render_cover();
            notify("封面已加入專案。");
        } catch (error) {
            console.error("匯入封面失敗：", error);
            notify("無法讀取封面圖片。");
        } finally {
            importing_cover = false;
        }
    }

    function sanitize_filename(filename) {
        return String(filename || "未命名書籍")
            .replace(/[\\/:*?"<>|\u0000-\u001F]/g, "_")
            .slice(0, 90) || "未命名書籍";
    }

    function download_blob(blob, filename) {
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = filename;
        document.body.append(link);
        link.click();
        link.remove();

        // Delay revocation: some Android download handlers access the URL later.
        setTimeout(() => URL.revokeObjectURL(url), 30000);
    }

    async function export_book() {
        return with_book_transaction(async () => {
            if (importing_txt_files || importing_cover) {
                throw new Error("請先完成檔案匯入");
            }
            const button = get_element("export_epub_button");
            button.disabled = true;
            try {
                await flush_save();
                const blob = epub.export_epub(current_book);
                show_view("preview_view");
                await window.SlowPreview.open(blob, current_book.direction);
                preview_blob = blob;
                get_element("epub_filename").value = sanitize_filename(current_book.title);
                get_element("preview_download").disabled = false;
                get_element("preview_version").textContent = book_dirty ? "預覽草稿（未正式存檔）" : "正式版本";
            } catch (error) {
                window.SlowPreview.close();
                show_view("book_view");
                notify(`預覽失敗：${error.message}`);
            } finally {
                button.disabled = false;
            }
        });
    }

    async function backup_project() {
        // A backup is explicitly a copy of the current working content, not a commit.
        const document_data = {
            format: "slow_epub_v2_project",
            version: 2,
            exported_at: new Date().toISOString(),
            book: current_book,
            categories: settings.categories.filter((category) => current_book.category_ids.includes(category.id))
        };
        const backup_text = JSON.stringify(document_data, null, 2);
        const blob = new Blob([backup_text], { type: "application/json;charset=utf-8" });
        download_blob(blob, `${sanitize_filename(current_book.title)}.slow-epub.json`);
        notify(book_dirty ? "已下載目前草稿的專案備份" : "已下載正式專案備份");
    }

    async function restore_project() {
        const input = get_element("restore_project_input");
        const file = input.files[0];

        if (!file) {
            return;
        }

        try {
            const parsed = JSON.parse(await file.text());

            if (parsed.format !== "slow_epub_v2_project" || parsed.version !== 2 || !parsed.book) {
                throw new Error("不是本工具的專案備份格式。");
            }

            validate_backup_book(parsed.book);
            const book = normalize_book(parsed.book);
            const next_settings = structuredClone(settings);
            for (const category of parsed.categories || []) {
                if (!category || typeof category.id !== "string" || typeof category.name !== "string") throw new Error("分類資料錯誤");
                const existing = next_settings.categories.find((entry) => entry.id === category.id);
                if (!existing) next_settings.categories.push(category);
                else if (existing.name !== category.name) {
                    const new_id = create_id();
                    next_settings.categories.push({ ...category, id: new_id });
                    book.category_ids = book.category_ids.map((id) => id === category.id ? new_id : id);
                }
            }
            book.category_ids = book.category_ids.filter((id) => next_settings.categories.some((category) => category.id === id));

            // Import as a new project, never silently overwrite an existing one.
            book.id = create_id();
            book.created_at = new Date().toISOString();
            book.updated_at = book.created_at;
            await settings_queue.catch(() => undefined);
            await storage.replace_library([...(await storage.get_all_books()), book], next_settings);
            settings = next_settings;
            await open_book(book.id);
            notify("專案已還原");
        } catch (error) {
            console.error("還原專案失敗：", error);
            notify(`無法還原：${error.message}`);
        } finally {
            input.value = "";
        }
    }

    async function handle_home_row_click(event) {
        const target = event.target.closest("button[data-action]");

        if (!target) {
            return;
        }

        const book_id = target.dataset.id;

        if (target.dataset.action === "open-book") {
            await open_book(book_id);
        }

        if (target.dataset.action === "manage-book") {
            await manage_book(book_id);
        }

        if (target.dataset.action === "delete-book") {
            if (!window.confirm("確定刪除整本書的本機暫存？這個動作無法復原。")) {
                return;
            }

            await storage.delete_book(book_id);
            await render_home();
            notify("已刪除本機專案。");
        }
    }

    function handle_section_row_click(event) {
        const target = event.target.closest("button[data-action]");

        if (!target) {
            return;
        }

        const section_id = target.dataset.id;
        const action = target.dataset.action;

        if (action === "toggle-children") {
            expanded_parent_id = expanded_parent_id === section_id ? null : section_id;
            render_sections();
        } else if (action === "edit-section") {
            open_editor(section_id);
        } else if (action === "move-up") {
            move_section(section_id, -1);
        } else if (action === "move-down") {
            move_section(section_id, 1);
        } else if (action === "add-child") {
            const parent = current_book.sections.find((section) => section.id === section_id);

            if (parent && !parent.parent_id) {
                const child = create_section("新子節", "page");
                child.parent_id = parent.id;
                open_editor(child.id, child);
            }
        } else if (action === "delete-section") {
            delete_section(section_id);
        }
    }

    function update_metadata(key, value) {
        if (!current_book) {
            return;
        }

        current_book[key] = value;

        if (key === "title") {
            get_element("book_heading").textContent = value || "未命名書籍";
        }

        schedule_save();
    }

    function update_section_format(key, value) {
        const section = get_active_section();

        if (!section) {
            return;
        }

        section.format[key] = value;
        mark_editor_changed();
        schedule_preview();
    }

    function bind_events() {
        get_element("create_book_button").addEventListener("click", async () => {
            await flush_save();
            const book = create_book();
            await storage.save_book(book);
            await open_book(book.id);
            get_element("metadata_details").open = true;
        });

        get_element("books_list").addEventListener("click", (event) => {
            handle_home_row_click(event).catch((error) => {
                console.error(error);
                notify("無法開啟或刪除專案。");
            });
        });
        get_element("sections_list").addEventListener("click", handle_section_row_click);
        get_element("restore_project_input").addEventListener("change", restore_project);
        get_element("book_home_button").addEventListener("click", go_home);
        get_element("book_save_button").addEventListener("click", commit_current_book);
        get_element("book_cancel_button").addEventListener("click", cancel_current_book);
        get_element("editor_back_button").addEventListener("click", cancel_editor);
        get_element("editor_cancel_button").addEventListener("click", cancel_editor);
        get_element("editor_save_button").addEventListener("click", save_editor);
        get_element("export_epub_button").addEventListener("click", export_book);
        get_element("backup_project_button").addEventListener("click", backup_project);
        get_element("auto_import_button").addEventListener("click", () => handle_import(true));
        get_element("plain_import_button").addEventListener("click", () => handle_import(false));
        get_element("add_chapter_button").addEventListener("click", () => {
            const section = create_section("新章節", "chapter");
            open_editor(section.id, section);
        });
        get_element("add_page_button").addEventListener("click", () => {
            const section = create_section("新內頁／番外", "page");
            open_editor(section.id, section);
        });
        get_element("add_group_button").addEventListener("click", () => {
            const group = create_section("新目錄分類", "group");
            open_editor(group.id, group);
        });
        get_element("generate_toc_page").addEventListener("change", (event) => {
            current_book.generate_toc_page = event.target.checked;
            schedule_save();
        });
        for (const control_id of Object.keys(toc_control_fields)) {
            const control = get_element(control_id);
            const event_name = control.tagName === "SELECT" || control.type === "checkbox"
                ? "change"
                : "input";
            control.addEventListener(event_name, () => update_toc_style(control_id, control));
        }

        get_element("toc_reset_button").addEventListener("click", reset_toc_style);
        get_element("toc_style_details").addEventListener("toggle", () => {
            if (get_element("toc_style_details").open) {
                render_toc_preview();
            }
        });
        get_element("toc_preview").addEventListener("click", (event) => {
            const link = event.composedPath().find((item) =>
                item instanceof HTMLAnchorElement && item.dataset.target_title
            );

            if (link) {
                event.preventDefault();
                get_element("toc_preview_jump").textContent =
                    `跳轉測試：將前往「${link.dataset.target_title}」。`;
            }
        });
        get_element("txt_file_input").addEventListener("change", read_txt_file);
        get_element("txt_encoding").addEventListener("change", read_txt_file);
        get_element("batch_import_button").addEventListener("click", batch_import_txt_files);
        get_element("cover_file_input").addEventListener("change", change_cover);
        get_element("remove_cover_button").addEventListener("click", () => {
            current_book.cover = null;
            get_element("cover_file_input").value = "";
            schedule_save();
            render_cover();
        });

        const metadata_fields = {
            book_title: "title",
            book_author: "author",
            book_language: "language",
            book_publisher: "publisher",
            book_description: "description",
            book_rights: "rights",
            book_subtitle: "subtitle",
            book_series: "series",
            book_series_order: "series_order",
            book_isbn: "isbn",
            book_edition: "edition",
            book_publication_date: "publication_date",
            book_private_note: "private_note",
            book_direction: "direction"
        };

        for (const [element_id, key] of Object.entries(metadata_fields)) {
            get_element(element_id).addEventListener("input", (event) => {
                update_metadata(key, event.target.value);
            });
        }

        get_element("section_title").addEventListener("input", (event) => {
            const section = get_active_section();

            if (section) {
                section.title = event.target.value;
                mark_editor_changed();
                schedule_preview();
            }
        });

        get_element("section_parent").addEventListener("change", (event) => {
            const section = get_active_section();

            if (section) {
                section.parent_id = event.target.value || null;
                mark_editor_changed();
            }
        });

        get_element("section_body").addEventListener("input", (event) => {
            const section = get_active_section();

            if (section) {
                section.body = event.target.value;
                mark_editor_changed();
                schedule_preview();
                render_editor_count();
            }
        });
        get_element("illustration_details").addEventListener("toggle", () => {
            if (get_element("illustration_details").open) {
                render_illustrations();
            }
        });

        get_element("section_in_toc").addEventListener("change", (event) => {
            const section = get_active_section();

            if (section) {
                section.include_toc = event.target.checked;
                mark_editor_changed();
            }
        });

        const format_controls = {
            section_indent: "indent",
            section_align: "align",
            section_line_height: "line_height",
            section_gap: "gap"
        };

        for (const [element_id, key] of Object.entries(format_controls)) {
            get_element(element_id).addEventListener("change", (event) => {
                update_section_format(key, event.target.value);
            });
        }

        get_element("manual_split_button").addEventListener("click", manual_split);
        get_element("add_illustration_button").addEventListener("click", add_illustration);
        get_element("illustrations_list").addEventListener("input", update_illustration);
        get_element("illustrations_list").addEventListener("change", update_illustration);
        get_element("illustrations_list").addEventListener("click", handle_illustration_action);
        get_element("preview_details").addEventListener("toggle", render_preview);
        get_element("search_button").addEventListener("click", search_book);
        get_element("replace_all_button").addEventListener("click", replace_all);
        get_element("search_results").addEventListener("click", (event) => {
            const target = event.target.closest("button[data-action='search-section']");

            if (!target) {
                return;
            }

            open_editor(target.dataset.id);
            const needle = get_element("search_text").value;
            const position = get_element("section_body").value.indexOf(needle);

            if (position >= 0) {
                const body = get_element("section_body");
                body.focus();
                body.setSelectionRange(position, position + needle.length);
            }
        });

        document.addEventListener("visibilitychange", () => {
            if (document.visibilityState === "hidden" && current_book && save_timer !== null && !book_transaction_busy) {
                clearTimeout(save_timer);
                save_timer = null;
                enqueue_save().catch(() => undefined);
            }
        });
        window.addEventListener("beforeunload", (event) => {
            if (current_book && book_dirty) {
                if (save_timer !== null && !book_transaction_busy) {
                    clearTimeout(save_timer);
                    save_timer = null;
                    enqueue_save().catch(() => undefined);
                }
                event.preventDefault();
                event.returnValue = "";
            }
        });
    }

    function validate_backup_image(image) {
        if (!image || typeof image.data_url !== "string" || !/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/i.test(image.data_url) || image.data_url.length > 12 * 1024 * 1024) {
            throw new Error("備份內圖片格式錯誤");
        }
    }

    function validate_backup_book(book, depth = 0) {
        if (!book || typeof book.id !== "string" || !Array.isArray(book.sections) || depth > 1) throw new Error("書籍資料格式錯誤");
        if (book.cover) validate_backup_image(book.cover);
        const ids = new Set();
        for (const section of book.sections) {
            if (!section || typeof section.id !== "string" || ids.has(section.id) || typeof section.body !== "string" || !Array.isArray(section.images)) throw new Error("章節資料格式錯誤");
            ids.add(section.id);
            for (const image of section.images) validate_backup_image(image);
            // Draft books may have unresolved markers. Preserve them rather than
            // silently dropping material during restore; export checks them.
        }
        for (const snapshot of book.snapshots || []) validate_backup_book(snapshot.state, depth + 1);
    }

    function dialog(title) {
        const host = get_element("work_content");
        host.replaceChildren(create_text_element("h3", title));
        if (!get_element("work_dialog").open) get_element("work_dialog").showModal();
        return host;
    }

    function action(host, title, handler) {
        const button = create_button(title, "", "");
        button.onclick = async () => {
            try {
                await handler();
            } catch (error) {
                alert(error.message);
            }
        };
        host.append(button);
        return button;
    }

    function close_dialog() {
        get_element("work_dialog").close();
    }

    function render_categories() {
        const host = get_element("categories_list");
        host.replaceChildren();
        for (const [index, category] of settings.categories.entries()) {
            const row = create_text_element("div", "", "action-row");
            const label = document.createElement("label");
            label.className = "checkbox-line";
            const box = document.createElement("input");
            box.type = "checkbox";
            box.checked = selected_categories.has(category.id);
            box.onchange = () => {
                if (box.checked) selected_categories.add(category.id);
                else selected_categories.delete(category.id);
                render_home();
            };
            label.append(box, document.createTextNode(category.name));
            row.append(label);
            action(row, "改名", () => {
                const name = prompt("分類名稱", category.name)?.trim();
                if (name) { category.name = name; save_settings(); render_home(); }
            });
            action(row, "↑", () => {
                if (index === 0) return;
                settings.categories.splice(index, 1);
                settings.categories.splice(index - 1, 0, category);
                save_settings();
                render_home();
            });
            action(row, "刪除", async () => {
                if (!confirm(`刪除分類「${category.name}」？書籍不會刪除。`)) return;
                const books = await storage.get_all_books();
                for (const book of books) {
                    book.category_ids = (book.category_ids || []).filter((id) => id !== category.id);
                }
                await settings_queue.catch(() => undefined);
                const next_settings = { ...settings, categories: settings.categories.filter((entry) => entry.id !== category.id) };
                await storage.replace_library(books, next_settings);
                settings = next_settings;
                selected_categories.delete(category.id);
                render_home();
            });
            host.append(row);
        }
    }

    async function manage_book(id) {
        const book = normalize_book(await storage.get_book(id));
        const draft = await storage.get_draft(id);
        const host = dialog(book.title);
        action(host, book.pinned ? "取消置頂" : "置頂", async () => {
            book.pinned = !book.pinned;
            await storage.save_book(book);
            close_dialog();
            render_home();
        });
        action(host, book.archived ? "解除封存" : "封存", async () => {
            book.archived = !book.archived;
            await storage.save_book(book);
            close_dialog();
            render_home();
        });
        action(host, draft ? "複製正式版本" : "複製書籍", async () => {
            const title = prompt("新書名", `${book.title}（副本）`);
            if (title === null) return;
            const copy = structuredClone(book);
            copy.id = create_id();
            copy.title = title || book.title;
            copy.created_at = copy.updated_at = new Date().toISOString();
            copy.pinned = copy.archived = false;
            copy.snapshots = [];
            await storage.save_book(copy);
            close_dialog();
            await render_home();
        });
        action(host, "刪除", async () => {
            if (!confirm(`刪除「${book.title}」？`)) return;
            await storage.delete_book(id);
            close_dialog();
            await render_home();
        });
        host.append(create_text_element("h4", "分類"));
        for (const category of settings.categories) {
            const label = document.createElement("label");
            label.className = "checkbox-line";
            const box = document.createElement("input");
            box.type = "checkbox";
            box.checked = book.category_ids.includes(category.id);
            box.onchange = async () => {
                const ids = new Set(book.category_ids);
                if (box.checked) ids.add(category.id);
                else ids.delete(category.id);
                book.category_ids = [...ids];
                await storage.save_book(book);
                render_home();
            };
            label.append(box, document.createTextNode(category.name));
            host.append(label);
        }
    }

    function create_snapshot() {
        const state = structuredClone(current_book);
        delete state.snapshots;
        current_book.snapshots.push({ id: create_id(), time: new Date().toISOString(), state });
        schedule_save();
    }

    function show_snapshots() {
        const host = dialog("歷史版本");
        for (const snapshot of current_book.snapshots) {
            const row = create_text_element("div", "", "action-row");
            row.append(create_text_element("span", new Date(snapshot.time).toLocaleString()));
            action(row, "還原此版本", () => {
                if (!confirm("還原此版本至書籍草稿？目前內容將建立還原點。")) return;
                create_snapshot();
                const snapshots = current_book.snapshots;
                const { id, pinned, archived, category_ids } = current_book;
                current_book = normalize_book({ ...structuredClone(snapshot.state), id, pinned, archived, category_ids, snapshots });
                schedule_save();
                close_dialog();
                render_book();
            });
            action(row, "刪除", () => {
                if (!confirm("刪除此歷史版本？")) return;
                current_book.snapshots = current_book.snapshots.filter((entry) => entry.id !== snapshot.id);
                schedule_save();
                show_snapshots();
            });
            host.append(row);
        }
    }

    function format_dialog(format, callback) {
        const host = dialog("排版設定");
        const controls = {};
        for (const [key, label] of [["indent", "首行縮排"], ["align", "對齊"], ["line_height", "行距"], ["gap", "段距"]]) {
            const control = get_element(`section_${key}`).cloneNode(true);
            control.removeAttribute("id");
            control.value = format[key];
            const field = create_text_element("label", label);
            field.append(control);
            host.append(field);
            controls[key] = control;
        }
        action(host, "儲存", () => {
            callback(Object.fromEntries(Object.entries(controls).map(([key, control]) => [key, control.value])));
            close_dialog();
        });
    }

    function batch_manage() {
        const selected = current_book.sections.filter((section) => selected_sections.has(section.id));
        if (!selected.length) return notify("尚未選取章節");
        const host = dialog(`已選取 ${selected.length} 項`);
        function apply(callback) {
            if (confirm("先建立還原點？")) create_snapshot();
            callback();
            current_book.sections = arrange_sections(current_book.sections);
            schedule_save();
            close_dialog();
            render_sections();
            render_toc_preview();
        }
        action(host, "刪除", () => {
            if (!confirm(`刪除所選 ${selected.length} 項？未選取子節保留。`)) return;
            apply(() => {
                current_book.sections = current_book.sections.filter((section) => !selected_sections.has(section.id));
                for (const section of current_book.sections) {
                    if (selected_sections.has(section.parent_id)) section.parent_id = null;
                }
                selected_sections.clear();
            });
        });
        action(host, "列入目錄", () => apply(() => selected.forEach((section) => { section.include_toc = true; })));
        action(host, "不列目錄", () => apply(() => selected.forEach((section) => { if (section.type !== "group") section.include_toc = false; })));
        action(host, "批次排版", () => format_dialog(current_book.default_format, (format) => apply(() => selected.forEach((section) => { section.format = { ...format }; }))));
        action(host, "移至同層最前", () => apply(() => {
            current_book.sections = [...selected, ...current_book.sections.filter((section) => !selected_sections.has(section.id))];
        }));
        action(host, "移至同層最後", () => apply(() => {
            current_book.sections = [...current_book.sections.filter((section) => !selected_sections.has(section.id)), ...selected];
        }));
        const parent = document.createElement("select");
        parent.append(new Option("最上層", ""));
        for (const section of current_book.sections.filter((entry) => !entry.parent_id && !selected_sections.has(entry.id))) parent.append(new Option(section.title, section.id));
        host.append(parent);
        action(host, "調整上層", () => {
            if (parent.value && selected.some((entry) => entry.type === "group" || section_has_children(entry.id))) throw new Error("分類或有子節的章節不可改為子節");
            apply(() => selected.forEach((entry) => { entry.parent_id = parent.value || null; }));
        });
    }

    function render_notes() {
        const section = get_active_section();
        const host = get_element("notes_list");
        host.replaceChildren();
        for (const [index, note] of (section?.notes || []).entries()) {
            const row = create_text_element("div", "", "action-row");
            row.append(create_text_element("span", `[${index + 1}] ${note.text}`));
            action(row, "修改", () => {
                const text = prompt("腳註", note.text);
                if (text !== null) { note.text = text; mark_editor_changed(); render_notes(); }
            });
            action(row, "移除", () => {
                section.notes = section.notes.filter((entry) => entry.id !== note.id);
                section.body = section.body.replaceAll(`[[slow_note:${note.id}]]`, "");
                get_element("section_body").value = section.body;
                mark_editor_changed();
                render_notes();
                render_editor_count();
            });
            host.append(row);
        }
    }

    function insert_handwriting(data, title_image = false) {
        const section = get_active_section();
        if (!section) return;
        if (title_image) {
            for (const image of section.images.filter((entry) => entry.title_image)) {
                section.body = illustrations.remove_marker(section.body, image.id);
            }
            section.images = section.images.filter((entry) => !entry.title_image);
        }
        const image = illustrations.normalize_image({ ...structuredClone(data), id: create_id(), name: title_image ? "手寫標題" : "手寫素材", alt: title_image ? section.title : "", title_image });
        const editor = get_element("section_body");
        const placement = illustrations.insert_marker(section.body, image.id, title_image ? "start" : get_element("illustration_position").value, editor.selectionStart);
        section.images.push(image);
        section.body = editor.value = placement.body;
        mark_editor_changed();
        render_illustrations();
        render_editor_count();
        schedule_preview();
    }

    async function show_assets(pick = false) {
        const host = dialog(pick ? "選用素材" : "素材庫");
        if (!pick) action(host, "新增手寫素材", () => {
            close_dialog();
            window.SlowHandwriting.open((data) => {
                settings.assets.push({ ...data, id: create_id(), name: "手寫素材" });
                save_settings();
                show_assets();
            });
        });
        const books = await storage.get_all_books();
        const all = books.filter((book) => book.id !== current_book.id).concat([current_book]);
        const entries = [...settings.assets.map((asset) => ({ asset, saved: true }))];
        for (const book of all) {
            if (book.cover) entries.push({ asset: book.cover, book: book.title });
            for (const section of book.sections) for (const asset of section.images || []) entries.push({ asset, book: book.title });
        }
        for (const entry of entries) {
            const row = create_text_element("div", "", "action-row");
            const img = document.createElement("img");
            img.src = entry.asset.data_url;
            img.alt = entry.asset.name || "素材";
            img.loading = "lazy";
            row.append(img, create_text_element("span", entry.asset.name || entry.book || "素材"));
            if (pick) action(row, "插入", () => { insert_handwriting(entry.asset); close_dialog(); });
            else if (!entry.saved) action(row, "收藏素材", () => {
                settings.assets.push({ ...structuredClone(entry.asset), id: create_id() });
                save_settings();
                show_assets();
            });
            else {
                if (entry.asset.handwriting) action(row, "重寫收藏", () => {
                    close_dialog();
                    window.SlowHandwriting.open((data) => {
                        Object.assign(entry.asset, data);
                        save_settings();
                        show_assets();
                    }, entry.asset.handwriting);
                });
                action(row, "移除收藏", () => {
                    if (!confirm("移除收藏？已插入書籍的獨立副本不受影響。")) return;
                    settings.assets = settings.assets.filter((asset) => asset.id !== entry.asset.id);
                    save_settings();
                    show_assets();
                });
            }
            host.append(row);
        }
    }

    function bind_v2() {
        window.SlowHandwriting.bind();
        window.SlowPreview.bind();
        get_element("work_close").onclick = close_dialog;
        for (const id of ["book_sort", "book_mode", "book_filter"]) {
            const control = get_element(id);
            if (settings.preferences?.[id]) control.value = settings.preferences[id];
            control.onchange = () => {
                settings.preferences[id] = control.value;
                save_settings();
                render_home();
            };
        }
        get_element("book_search").oninput = render_home;
        get_element("add_category").onclick = () => {
            const name = prompt("分類名稱")?.trim();
            if (name) { settings.categories.push({ id: create_id(), name }); save_settings(); render_home(); }
        };
        get_element("backup_library").onclick = async () => {
            await settings_queue.catch(() => undefined);
            const books = await storage.get_all_books();
            const drafts = await storage.get_all_drafts();
            const backup = { format: "slow_epub_v2_library", version: 2, books, drafts, settings };
            download_blob(new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" }), "slow-epub-v2-library.json");
        };
        get_element("restore_library").onchange = async (event) => {
            try {
                const file = event.target.files[0];
                if (!file) return;
                const backup = JSON.parse(await file.text());
                if (backup.format !== "slow_epub_v2_library" || backup.version !== 2 || !Array.isArray(backup.books) || !Array.isArray(backup.settings?.categories) || !Array.isArray(backup.settings?.assets) || !Array.isArray(backup.settings?.templates)) throw new Error("備份格式錯誤");
                if (!confirm("以備份完整覆蓋 V2 全庫？請先備份目前資料。")) return;
                for (const book of backup.books) validate_backup_book(book);
                for (const asset of backup.settings.assets) validate_backup_image(asset);
                const books = backup.books.map(normalize_book);
                if (new Set(books.map((book) => book.id)).size !== books.length) throw new Error("書籍 ID 重複");
                await settings_queue.catch(() => undefined);
                const drafts = backup.drafts || [];
                if (!Array.isArray(drafts) || new Set(drafts.map((draft) => draft.id)).size !== drafts.length) throw new Error("草稿資料錯誤");
                for (const draft of drafts) {
                    if (!books.some((book) => book.id === draft.id) || draft.book?.id !== draft.id) throw new Error("草稿缺少對應書籍");
                    validate_backup_book(draft.book);
                    if (draft.editor) {
                        const sections = [draft.editor.section, draft.editor.pending_split].filter(Boolean);
                        validate_backup_book({ ...draft.book, snapshots: [], sections });
                    }
                }
                await storage.replace_library(books, backup.settings, drafts);
                settings = { preferences: {}, ...backup.settings };
                for (const id of ["book_sort", "book_mode", "book_filter"]) {
                    if (settings.preferences[id]) get_element(id).value = settings.preferences[id];
                }
                selected_categories.clear();
                await render_home();
            } catch (error) { notify(`還原失敗：${error.message}`); }
            finally { event.target.value = ""; }
        };
        get_element("import_document").onchange = async (event) => {
            const input = event.target;
            try {
                if (!input.files[0]) return;
                input.disabled = true;
                const imported = await window.SlowDocumentImport.read(input.files[0]);
                const book = normalize_book({ ...create_book(), ...imported });
                await storage.save_book(book);
                await open_book(book.id);
                notify("匯入完成（純文字轉換）");
            } catch (error) { notify(`匯入失敗：${error.message}`); }
            finally { input.value = ""; input.disabled = false; }
        };
        get_element("section_search").oninput = render_sections;
        get_element("batch_select").onclick = () => {
            const matching = current_book.sections.filter((section) => section.title.toLowerCase().includes(get_element("section_search").value.trim().toLowerCase()));
            const all = matching.every((section) => selected_sections.has(section.id));
            for (const section of matching) {
                if (all) selected_sections.delete(section.id);
                else selected_sections.add(section.id);
            }
            render_sections();
        };
        get_element("batch_mode").onclick = () => {
            batch_mode = !batch_mode;
            if (!batch_mode) selected_sections.clear();
            render_sections();
        };
        get_element("batch_action").onclick = batch_manage;
        get_element("export_txt").onclick = () => {
            const text = current_book.sections.filter((section) => section.type !== "group").map((section) => `${section.title}\n${section.body.replace(/^\\s*\\[\\[slow_image:[0-9a-f-]{36}\\]\\]\\s*$/gim, "").replace(/\\[\\[slow_note:[0-9a-f-]{36}\\]\\]/gi, "")}`).join("\n\n");
            download_blob(new Blob([text], { type: "text/plain;charset=utf-8" }), `${sanitize_filename(current_book.title)}.txt`);
        };
        get_element("make_snapshot").onclick = () => { create_snapshot(); notify("已建立還原點（書籍草稿）"); };
        get_element("show_snapshots").onclick = show_snapshots;
        get_element("default_format").onclick = () => format_dialog(current_book.default_format, (format) => { current_book.default_format = format; schedule_save(); });
        get_element("save_template").onclick = () => {
            const name = prompt("範本名稱")?.trim();
            if (name) { settings.templates.push({ name, format: structuredClone(current_book.default_format) }); save_settings(); }
        };
        get_element("use_template").onclick = () => {
            const host = dialog("排版範本");
            for (const template of settings.templates) action(host, template.name, () => {
                current_book.default_format = structuredClone(template.format);
                if (confirm("同時套用到所有現有章節？")) {
                    create_snapshot();
                    current_book.sections.forEach((section) => { section.format = structuredClone(template.format); });
                }
                schedule_save();
                close_dialog();
            });
        };
        get_element("resume_section").onclick = () => { if (current_book.last_section) open_editor(current_book.last_section); };
        get_element("check_book").onclick = () => {
            const host = dialog("書籍檢查");
            try { epub.export_epub(current_book); host.append(create_text_element("p", "封裝檢查通過")); }
            catch (error) { host.append(create_text_element("p", error.message)); }
            for (const section of current_book.sections.filter((entry) => entry.type !== "group")) {
                if (!section.title.trim() || (!section.body.trim() && !section.images.length)) host.append(create_text_element("p", `空白內容／標題：${section.title}`));
            }
        };
        get_element("add_note").onclick = () => {
            const text = prompt("腳註內容");
            if (!text?.trim()) return;
            const section = get_active_section();
            const editor = get_element("section_body");
            const id = create_id();
            section.notes.push({ id, text });
            editor.setRangeText(`[[slow_note:${id}]]`, editor.selectionStart, editor.selectionStart, "end");
            section.body = editor.value;
            mark_editor_changed();
            render_notes();
            render_editor_count();
        };
        get_element("hand_insert").onclick = () => window.SlowHandwriting.open((data) => insert_handwriting(data));
        get_element("hand_title").onclick = () => window.SlowHandwriting.open((data) => insert_handwriting(data, true));
        get_element("hand_cover").onclick = () => window.SlowHandwriting.open((data) => {
            current_book.cover = { ...data, name: "手寫封面", mime: "image/png" };
            schedule_save();
            render_cover();
        }, current_book.cover?.handwriting, 0.7);
        get_element("show_assets").onclick = () => show_assets();
        get_element("reuse_asset").onclick = () => show_assets(true);
        get_element("preview_back").onclick = () => {
            preview_blob = null;
            window.SlowPreview.close();
            render_book();
        };
        get_element("preview_download").onclick = () => {
            if (!preview_blob) return notify("請重新預覽");
            const name = sanitize_filename(get_element("epub_filename").value).replace(/\.epub$/i, "");
            download_blob(preview_blob, `${name}.epub`);
        };
        document.addEventListener("toggle", (event) => {
            const detail = event.target;
            if (detail.tagName !== "DETAILS" || !detail.open) return;
            const scope = detail.closest(".view");
            for (const other of scope?.querySelectorAll("details[open]") || []) {
                if (other !== detail && !other.contains(detail) && !detail.contains(other)) other.open = false;
            }
        }, true);
    }

    async function initialize() {
        try {
            await storage.open_database();
            settings = { ...settings, ...(await storage.get_settings() || {}) };
            bind_events();
            bind_v2();
            await render_home();
            show_view("home_view");
        } catch (error) {
            console.error("啟動本機資料庫失敗：", error);
            notify("無法開啟瀏覽器暫存。請改用 HTTPS 網址開啟本工具，並允許網站儲存資料。");
        }
    }

    initialize();
}());
