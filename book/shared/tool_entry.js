/* 固定入口只載入資料檔中的合法版本。 */
(function () {
    "use strict";

    const tool = document.body.dataset.bookPage;
    const config = window.SlowlyBookData[`${tool}_versions`];
    const version = config?.versions.find(item => item.id === config.default_version);
    const valid_path = new RegExp(`^${tool}/[a-z0-9_-]+/index\\.html$`, "i");

    if (version && valid_path.test(version.page)) {
        window.location.replace(new URL("../" + version.page, window.location.href));
    }
})();
