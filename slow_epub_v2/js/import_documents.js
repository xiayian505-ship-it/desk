/* Convert supported documents to plain-text sections and local image resources. */
(function () {
    "use strict";
    const elements = (node, name) => Array.from(node.getElementsByTagNameNS("*", name));
    function id() {
        if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
        const bytes = crypto.getRandomValues(new Uint8Array(16));
        bytes[6] = (bytes[6] & 15) | 64;
        bytes[8] = (bytes[8] & 63) | 128;
        const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
        return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    }

    async function image_data(zip, path) {
        if (!/\.(png|jpe?g)$/i.test(path) || !zip.has(path)) return null;
        const bytes = await zip.read_bytes(path);
        if (bytes.length > 8 * 1024 * 1024) throw new Error("圖片超過 8 MB");
        const mime = /\.png$/i.test(path) ? "image/png" : "image/jpeg";
        const valid = mime === "image/png" ? [137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => bytes[index] === byte) : bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
        if (!valid) throw new Error("圖片格式錯誤：" + path);
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = reject;
            reader.readAsDataURL(new Blob([bytes], { type: mime }));
        });
    }

    async function import_epub(file) {
        const book = await LocalEpubBook.open(file);
        try {
            const xml = parse_epub_xml(await book.zip.read_text(book.base_path), book.base_path);
            const metadata = {};
            for (const [key, name] of Object.entries({ title: "title", author: "creator", language: "language", publisher: "publisher", description: "description", rights: "rights" })) {
                metadata[key] = elements(xml, name)[0]?.textContent || "";
            }
            metadata.title ||= book.book_title;
            metadata.language ||= "zh-TW";
            metadata.direction = elements(xml, "spine")[0]?.getAttribute("page-progression-direction") === "rtl" ? "vertical" : "horizontal";
            const cover = [...book.manifest.values()].find((entry) => entry.properties.split(/\s+/).includes("cover-image"));
            if (cover) {
                const data_url = await image_data(book.zip, cover.path);
                if (data_url) metadata.cover = { data_url, name: cover.path };
            }
            const sections = [];
            const section_by_path = new Map();
            for (const chapter of book.chapters) {
                if (chapter.properties.split(/\s+/).includes("nav")) {
                    metadata.generate_toc_page = true;
                    continue;
                }
                const doc = parse_epub_xml(await book.zip.read_text(chapter.path), chapter.path);
                const body = elements(doc, "body")[0];
                if (!body) continue;
                const lines = [];
                const images = [];
                const notes = [];
                const title_node = elements(body, "h1")[0];
                const note_nodes = new Map(elements(body, "aside").filter((node) => node.id).map((node) => [node.id, node]));
                const skip = new Set(["script", "style", "iframe", "object", "embed", "nav"]);
                async function walk(node) {
                    if (node.nodeType === 3) {
                        if (node.textContent.trim()) lines.push(node.textContent);
                        return;
                    }
                    if (node.nodeType !== 1 || skip.has(node.localName) || node === title_node || note_nodes.has(node.id)) return;
                    if (node.localName === "img") {
                        const src = node.getAttribute("src") || "";
                        if (/^(?:[a-z]+:|\/\/)/i.test(src)) return;
                        const data_url = await image_data(book.zip, resolve_epub_path(chapter.path, src));
                        if (data_url) {
                            const image = { id: id(), name: src.split("/").pop(), data_url, alt: node.getAttribute("alt") || "" };
                            images.push(image);
                            lines.push(SlowIllustrations.create_marker(image.id));
                        }
                        return;
                    }
                    if (["p", "h2", "h3", "h4", "li", "blockquote"].includes(node.localName) && !elements(node, "img").length) {
                        const copy = node.cloneNode(true);
                        for (const anchor of elements(copy, "a")) {
                            const target = note_nodes.get((anchor.getAttribute("href") || "").replace(/^#/, ""));
                            if (target) {
                                const note_copy = target.cloneNode(true);
                                for (const backlink of elements(note_copy, "a")) backlink.remove();
                                const note = { id: id(), text: note_copy.textContent.trim().replace(/^\d+\.\s*/, "") };
                                notes.push(note);
                                anchor.replaceWith(doc.createTextNode(`[[slow_note:${note.id}]]`));
                            }
                        }
                        for (const br of elements(copy, "br")) br.replaceWith(doc.createTextNode("\n"));
                        lines.push(copy.textContent);
                        return;
                    }
                    for (const child of node.childNodes) await walk(child);
                }
                if (title_node) {
                    const title_img = elements(title_node, "img")[0];
                    if (title_img) {
                        await walk(title_img);
                        if (images.length) images[0].title_image = true;
                    }
                }
                await walk(body);
                if (cover && images.length === 1 && images[0].data_url === metadata.cover?.data_url && !lines.some((line) => !SlowIllustrations.read_marker(line))) continue;
                const section = { id: id(), type: "chapter", title: title_node?.textContent.trim() || (title_node ? elements(title_node, "img")[0]?.getAttribute("alt") : "") || chapter.title, body: lines.join("\n"), images, notes };
                sections.push(section);
                section_by_path.set(chapter.path, section);
            }
            if (!sections.length) throw new Error("找不到可編輯的正文");
            // Map navigation entries to physical sections. Fragment-level entries
            // in the same XHTML cannot be represented separately in this build.
            const claimed = new Set();
            let parent = null;
            for (const entry of book.toc) {
                let section = section_by_path.get(entry.path);
                if (!entry.path && entry.depth === 0) {
                    section = { id: id(), type: "group", title: entry.title, body: "", images: [], notes: [] };
                    parent = section;
                    const next = book.toc.slice(book.toc.indexOf(entry) + 1).find((item) => item.path);
                    const position = sections.indexOf(section_by_path.get(next?.path));
                    sections.splice(position < 0 ? sections.length : position, 0, section);
                    continue;
                }
                if (!section || claimed.has(section.id)) continue;
                claimed.add(section.id);
                section.title = entry.title || section.title;
                if (entry.depth === 0) parent = section;
                else if (parent && parent !== section) section.parent_id = parent.id;
            }
            return { ...metadata, sections };
        } finally {
            book.close();
        }
    }

    async function import_docx(file) {
        const zip = new LocalZipReader(await file.arrayBuffer());
        const xml = parse_epub_xml(await zip.read_text("word/document.xml"), "word/document.xml");
        const sections = [];
        let paragraph_count = 0;
        let current = { id: id(), title: file.name.replace(/\.docx$/i, ""), type: "chapter", body: "", images: [], notes: [] };
        for (const paragraph of elements(xml, "p")) {
            const text = Array.from(paragraph.getElementsByTagNameNS("*", "*")).filter((node) => ["t", "tab", "br", "cr"].includes(node.localName)).map((node) => node.localName === "t" ? node.textContent : node.localName === "tab" ? "\t" : "\n").join("");
            const style = elements(paragraph, "pStyle")[0]?.getAttributeNS("http://schemas.openxmlformats.org/wordprocessingml/2006/main", "val") || "";
            if (/^(heading|標題)[1-9]$/i.test(style) && text.trim()) {
                if (paragraph_count || sections.length) sections.push(current);
                paragraph_count = 0;
                current = { id: id(), title: text, type: "chapter", body: "", images: [], notes: [] };
            } else {
                current.body += (paragraph_count ? "\n" : "") + text;
                paragraph_count += 1;
            }
        }
        sections.push(current);
        return { title: file.name.replace(/\.docx$/i, ""), sections };
    }

    async function read(file) {
        if (file.size > 64 * 1024 * 1024) throw new Error("檔案超過 64 MB");
        if (/\.epub$/i.test(file.name)) return import_epub(file);
        if (/\.docx$/i.test(file.name)) return import_docx(file);
        throw new Error("不支援此格式");
    }

    window.SlowDocumentImport = { read };
}());
