/* 慢慢製書室｜共用頁面導覽與舊版入口呈現。 */
(function (global) {
  "use strict";

  const catalog = global.SlowlyBook;
  const current_page = document.body.dataset.bookPage;
  const nav = document.getElementById("book_nav");
  const home_link = document.getElementById("book_home_link");
  const legacy_entries = document.getElementById("legacy_entries");

  home_link.href = catalog.home_url;

  catalog.categories.forEach(category => {
    const link = document.createElement("a");
    link.href = category.href;
    link.textContent = category.title;
    if (category.id === current_page) {
      link.setAttribute("aria-current", "page");
    }
    nav.append(link);
  });

  if (legacy_entries) {
    catalog.legacy_tools.forEach(tool => {
      // 尚無已確認網址時只顯示名稱，不建立無效的假連結。
      const entry = document.createElement(tool.href ? "a" : "div");
      entry.className = "book-entry";
      entry.textContent = tool.title;
      if (tool.href) {
        entry.href = tool.href;
        entry.target = "_blank";
        entry.rel = "noopener noreferrer";
      }
      legacy_entries.append(entry);
    });
  }
})(window);
