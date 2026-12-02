"use strict";

/* 位置以章節正文的 UTF-16 文字偏移保存，而非分頁號碼。
 * 同一檔案經雜湊識別；不承諾跨不同修訂稿的文字位置相容。 */
const ReaderPosition = (() => {
    function text_nodes(root) {
        const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
            acceptNode: node => {
                if (!node.data.trim() || node.parentElement.closest("style, script, svg, [hidden]")) {
                    return NodeFilter.FILTER_REJECT;
                }
                return NodeFilter.FILTER_ACCEPT;
            }
        });
        const nodes = [];
        let start = 0;
        while (walker.nextNode()) {
            const node = walker.currentNode;
            nodes.push({ node, start, end: start + node.length });
            start += node.length;
        }
        return nodes;
    }

    function point(nodes, offset) {
        const item = nodes.find(entry => offset < entry.end) || nodes.at(-1);
        if (!item) {
            return null;
        }
        return { node: item.node, offset: Math.max(0, Math.min(item.node.length, offset - item.start)) };
    }

    function range_at(root, start, end = start + 1) {
        const nodes = text_nodes(root);
        const first = point(nodes, start);
        const last = point(nodes, end);
        if (!first || !last) {
            return null;
        }
        const range = root.ownerDocument.createRange();
        range.setStart(first.node, first.offset);
        range.setEnd(last.node, last.offset);
        return range;
    }

    function selection_offsets(root, selection) {
        if (!selection || selection.isCollapsed || !selection.rangeCount) {
            return null;
        }
        const range = selection.getRangeAt(0);
        if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) {
            return null;
        }
        const nodes = text_nodes(root);
        const start = nodes.find(item => item.node === range.startContainer);
        const end = nodes.find(item => item.node === range.endContainer);
        if (!start || !end) {
            return null;
        }
        return { start: start.start + range.startOffset, end: end.start + range.endOffset, quote: selection.toString() };
    }

    function visible_offset(root, viewport, vertical, rtl) {
        const bounds = viewport.getBoundingClientRect();
        const nodes = text_nodes(root);
        const document = root.ownerDocument;
        const range = document.createRange();
        const visible = rect => rect.width > 0 && rect.height > 0 && rect.right > bounds.left + 1 && rect.left < bounds.right - 1 && rect.bottom > bounds.top + 1 && rect.top < bounds.bottom - 1;
        for (const item of nodes) {
            range.selectNodeContents(item.node);
            if (!Array.from(range.getClientRects()).some(visible)) {
                continue;
            }
            // 以文字區間二分尋找第一個可見字元，避免逐字掃描長章節。
            let low = 0;
            let high = item.node.length;
            while (high - low > 1) {
                const middle = Math.floor((low + high) / 2);
                range.setStart(item.node, low);
                range.setEnd(item.node, middle);
                if (Array.from(range.getClientRects()).some(visible)) {
                    high = middle;
                } else {
                    low = middle;
                }
            }
            return item.start + low;
        }
        return null;
    }

    return { range_at, selection_offsets, visible_offset };
})();
