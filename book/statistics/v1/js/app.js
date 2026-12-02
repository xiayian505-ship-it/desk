"use strict";

(function () {
    const manuscript = document.getElementById("manuscript");
    const action_status = document.getElementById("action_status");
    const select_button = document.getElementById("select_all");
    const copy_button = document.getElementById("copy_text");
    const clear_button = document.getElementById("clear_text");
    let page_active = true;
    let operation_version = 0;

    function show_status(message) {
        action_status.textContent = message;
    }

    function update_statistics() {
        const counts = count_text(manuscript.value);

        for (const [id, value] of Object.entries(counts)) {
            document.getElementById(id).textContent = String(value);
        }

        const is_empty = manuscript.value.length === 0;
        select_button.disabled = is_empty;
        copy_button.disabled = is_empty;
        clear_button.disabled = is_empty;
    }

    function select_manuscript() {
        manuscript.focus();
        manuscript.select();
        manuscript.setSelectionRange(0, manuscript.value.length);
    }

    async function paste_manuscript() {
        manuscript.focus();
        const selection_start = manuscript.selectionStart;
        const selection_end = manuscript.selectionEnd;
        const original_text = manuscript.value;
        const request_version = ++operation_version;

        try {
            if (!navigator.clipboard || !navigator.clipboard.readText) {
                throw new Error("Clipboard read unavailable");
            }

            const text = await navigator.clipboard.readText();

            // 不讓已失效的剪貼簿請求覆蓋使用者後續輸入，或重新填入離開頁面時清掉的文字。
            if (!page_active || request_version !== operation_version || manuscript.value !== original_text) {
                return;
            }

            manuscript.setRangeText(text, selection_start, selection_end, "end");
            update_statistics();
            show_status("");
        } catch (error) {
            if (page_active && request_version === operation_version) {
                manuscript.focus();
                show_status("請長按文字框貼上，或使用 Ctrl+V。");
            }
        }
    }

    async function copy_manuscript() {
        const text = manuscript.value;
        const request_version = ++operation_version;

        try {
            if (!navigator.clipboard || !navigator.clipboard.writeText) {
                throw new Error("Clipboard write unavailable");
            }

            await navigator.clipboard.writeText(text);

            if (page_active && request_version === operation_version) {
                show_status("已複製");
            }
        } catch (error) {
            if (!page_active || request_version !== operation_version) {
                return;
            }

            // 部分瀏覽器不開放 Clipboard API，保留原生選取及複製方式。
            select_manuscript();
            let copied = false;

            try {
                copied = document.execCommand("copy");
            } catch (fallback_error) {
                copied = false;
            }

            show_status(copied ? "已複製" : "已全選，請使用系統複製。");
        }
    }

    function reset_manuscript() {
        operation_version += 1;
        manuscript.value = "";
        show_status("");
        update_statistics();
    }

    document.getElementById("paste_text").addEventListener("click", paste_manuscript);
    select_button.addEventListener("click", select_manuscript);
    copy_button.addEventListener("click", copy_manuscript);
    clear_button.addEventListener("click", function () {
        reset_manuscript();
        manuscript.focus();
    });

    manuscript.addEventListener("input", function () {
        operation_version += 1;
        show_status("");
        update_statistics();
    });

    // 不使用任何儲存 API。離開頁面時清除原稿，返回快取頁面時也不還原。
    window.addEventListener("pagehide", function () {
        page_active = false;
        reset_manuscript();
    });

    window.addEventListener("pageshow", function () {
        page_active = true;
        reset_manuscript();
    });

    reset_manuscript();
})();
