# 慢慢 EPUB 製作器 V2

第一輪手機實測修訂版（V2.0-alpha.2）。暫定目錄 `slow_epub_v2/`。

完整靜態網站，無需安裝 npm 套件、無後端、無 CDN。解壓後整個目錄部署至 HTTPS 靜態網站，入口 `index.html`。本機開發可使用 `python -m http.server`。

V1、獨立閱讀器與原始手寫工具均不修改。V2 的 IndexedDB 名稱為 `slow_epub_v2_projects`，不讀寫 V1 的資料。V2 與 alpha.1 使用同一資料庫；本次升級至 IndexedDB 版本 3，新增 drafts store，保留原有 books、settings。更新前建議先在 alpha.1 匯出全庫備份，部署至同一網站來源，勿清除網站資料。請先關閉舊版分頁。實際升級尚待手機驗證。

## 原始碼

- `js/app.js`：沿用 V1 編輯流程，擴充書庫、章節、備份及素材操作。
- `js/storage.js`：書籍與全庫設定的 IndexedDB 儲存及交易。
- `js/text_import.js`：TXT 匯入。
- `js/illustrations.js`：插圖定位與資料驗證。
- `js/epub.js`、`js/zip_writer.js`：EPUB 3 與 ZIP 產生。
- `js/zip_reader.js`、`js/epub_reader.js`：沿用獨立閱讀器核心。
- `js/import_documents.js`：EPUB／DOCX 基本匯入。
- `js/handwriting.js`：手寫畫布、筆跡、PNG。
- `js/preview.js`：成品預覽及導覽。
- `css/style.css`：V1 黑白介面與必要新增版面。

所有交付原始碼未 Minify；ZIP 是交付容器，不是程式碼壓縮處理。

更新後的 v0.4 需求規格保留在 `docs/SLOW_EPUB_V2_SPEC.md`。實作現況與測試界線見 `docs/IMPLEMENTATION_STATUS.md`。規格並不代表已完成驗收。
