/* 慢慢製書室｜資料層，只驗證與解析網址，不控制介面。 */
(function (global) {
  "use strict";

  // 以本檔的位置作為 book/ 根目錄，子頁與本機預覽均可使用。
  const base_url = new URL("./", document.currentScript.src);
  const data = global.SlowlyBookData;

  function resolve_page(path) {
    const value = String(path || "").trim();
    if (!/^(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.html$/i.test(value)) {
      throw new Error(`[SlowlyBook] 分頁路徑無效：${value}`);
    }
    return new URL(value, base_url).href;
  }

  function resolve_external_href(value) {
    if (!value) {
      return null;
    }

    try {
      const url = new URL(value);
      if (url.protocol === "https:") {
        // 保留原本的字串，不重新組裝或更換既有公開路徑。
        return value;
      }
    } catch (error) {
      console.warn("[SlowlyBook] 舊版網址格式無效。", error);
    }
    return null;
  }

  const seen_ids = new Set();
  const categories = data.categories.map(category => {
    if (seen_ids.has(category.id)) {
      throw new Error(`[SlowlyBook] 重複的分類：${category.id}`);
    }
    seen_ids.add(category.id);
    return Object.freeze({
      ...category,
      href: resolve_page(category.page)
    });
  });

  const legacy_tools = data.legacy_tools.map(tool => Object.freeze({
    ...tool,
    href: resolve_external_href(tool.href)
  }));

  global.SlowlyBook = Object.freeze({
    categories: Object.freeze(categories),
    legacy_tools: Object.freeze(legacy_tools),
    home_url: resolve_page("index.html")
  });
})(window);
