/* 只有多個公開版本時才顯示版本連結。 */
(function () {
    "use strict";

    const tool = document.body.dataset.bookPage;
    const container = document.getElementById("tool_versions");
    const versions = window.SlowlyBookData[`${tool}_versions`]?.versions || [];
    const valid_path = new RegExp(`^${tool}/[a-z0-9_-]+/index\\.html$`, "i");
    const visible = versions.filter(version => valid_path.test(version.page));

    if (!container || visible.length < 2) {
        return;
    }

    for (const version of visible) {
        const link = document.createElement("a");
        link.className = "book_button";
        link.href = new URL("../../" + version.page, window.location.href).href;
        link.textContent = version.title;
        if (link.href === window.location.href) {
            link.setAttribute("aria-current", "page");
        }
        container.append(link);
    }
    container.hidden = false;
})();
