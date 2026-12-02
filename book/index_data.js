/* 慢慢製書室｜唯一導覽與舊版入口資料來源
 * 分頁順序依陣列排列；空分類不必填入任何工具。
 * page 為相對於 book/ 的實際 HTML 路徑。
 * 舊版入口沿用已公開的 HTTPS 網址，不搬動原專案。
 */
(function (global) {
  "use strict";

  global.SlowlyBookData = {
    categories: [
      { id: "home", title: "慢慢看", page: "index.html" },
      { id: "epub", title: "製書", page: "epub/index.html" },
      { id: "reader", title: "閱讀", page: "reader/index.html" },
      { id: "font", title: "字體", page: "font/index.html" },
      { id: "statistics", title: "統計", page: "statistics/index.html" }
    ],
    reader_versions: {
      default_version: "v1",
      versions: [
        { id: "v1", title: "v1", page: "reader/v1/index.html" }
      ]
    },
    epub_versions: {
      default_version: "v1",
      versions: [
        { id: "v1", title: "v1", page: "epub/v1/index.html" }
      ]
    },
    font_versions: {
      default_version: "v1",
      versions: [
        { id: "v1", title: "v1", page: "font/v1/index.html" }
      ]
    },
    statistics_versions: {
      default_version: "v1",
      versions: [
        { id: "v1", title: "v1", page: "statistics/v1/index.html" }
      ]
    },
    legacy_tools: [
      {
        id: "epub_v1",
        title: "EPUB 製作器 v1",
        href: "https://desk.stillnessbyslowly.com/slow_epub_v1/"
      },
      {
        id: "epub_v2",
        title: "EPUB 製作器 v2",
        href: "https://desk.stillnessbyslowly.com/slow_epub_v2/"
      },
      {
        id: "legacy_reader",
        title: "EPUB 閱讀器",
        href: "https://desk.stillnessbyslowly.com/sbs_reader/"
      },
      {
        id: "font_v1",
        title: "慢慢造字",
        href: "https://desk.stillnessbyslowly.com/slow_font_v1/"
      },
      {
        id: "count_v1",
        title: "字數統計",
        href: "https://desk.stillnessbyslowly.com/slow_count_v1/"
      }
    ]
  };
})(window);
