# 慢慢製書室｜正式版 v1

部署：將完整 `book/` 放到 `desk.stillnessbyslowly.com` 的網站根目錄。首頁 `https://desk.stillnessbyslowly.com/book/index.html`。

## 入口與版本

固定入口：`book/epub/`、`book/reader/`、`book/font/`、`book/statistics/`。各自的 `v1/index.html` 是可獨立公開的正式版第一代。`index_data.js` 的 `*_versions` 設定預設版本與可公開的版本列表；未來建立 v2 即可同時保留 v1。其他工具共用 `shared/tool_entry.js` 與 `shared/tool_versions.js`，閱讀器保留原有版本入口及切換邏輯。只有多個版本時顯示版本切換。

主站共用原有的 `index.css`、`index_style.css`、`index_data.js`、`index.js`、`index_style.js` 和 `shared/footer.css`，操作元件由 `book_style.css` 提供。使用原藝術字網站既有的 Outline Framework、responsive、Shine Text 資源；未複製軍火庫零件。各頁使用同分頁站內導覽，點主標返回慢慢看，舊版工具以新分頁開啟原址。不是單頁應用程式；切換頁面依靠各工具自己的本機紀錄恢復狀態，統計原稿則刻意清除。五個既有公開測試版的連結、資料庫及目錄完全不改。

## 製書

沿用使用者提供的 `slow_epub_v2.zip` 之 v2.0-alpha.2 功能與資料格式，獨立資料庫 `slowly-book-epub-v1`。保留書庫、分類、章節編輯、排版、素材、腳註、TXT/EPUB/DOCX 匯入、備份與還原、草稿與正式存檔、EPUB 匯出。既有 v2 備份格式保留，使用者可以自行匯出舊版備份再匯入；不直接遷移資料庫。`docs/` 是原有 v2 的需求與實作狀態參考，不代表本正式版的驗收結果。製作器的 ZIP 解壓保留舊版容量限制，EPUB 解析及預覽排版直接引用 `reader/v1/js/epub_reader.js`、`position.js`、`reading_view.js`。預覽預設尊重原書排版，預覽與下載使用同一個 EPUB Blob，不建立閱讀器書庫資料。

## 閱讀

保留上一份 `slowly_book_reader_v1.zip` 的閱讀器原始程式。獨立資料庫 `slowly-book-reader-v1`，EPUB、閱讀位置、書籤、劃線註記與自訂字型存本機。使用 SHA-256 辨識書籍。支援基本 EPUB 2 NCX、EPUB 3 nav 與流式排版。DRM、加密 ZIP、ZIP64、複雜固定版面、混淆字型與特殊媒體格式不保證支援。劃線顯示需要 CSS Custom Highlight API。固定版面保守縮放。製作器共用的是此版本閱讀核心；未來重寫閱讀器仍可保留 v1 供製作器使用。

## 字體

沿用原單檔慢慢造字的手寫畫布、單套字庫、TTF 與 PNG／合圖／批次 ZIP 輸出，分離 `font_maker.js`、`app.js`、`font.css`。獨立 IndexedDB `slowly-book-font-v1`，備用 localStorage 鍵也加上正式版專用前綴。原 JSON 備份格式保留。修正永久儲存失敗仍提示成功的問題；記憶體模式只顯示暫存，不冒稱永久儲存。字庫維持單套，未加入多字型專案管理。預設字型名稱慢慢造字、單字慢；預覽與 PNG 輸入留空。

## 統計

沿用已放大文字的舊版統計邏輯與操作，含總字元、含標點、不含標點及空白、標點、空白、非空白實體行（段落）、實體行數。Unicode code point 計算，CRLF 視作一個換行，標點採 Unicode P 類。原稿不使用任何儲存 API；pagehide/pageshow 清空，CSP 禁止網路連線及表單提交。剪貼簿 API 需要 HTTPS 及使用者授權，無權限時可用系統貼上、複製。

## 檢查與限制

JavaScript 語法、HTML ID 唯一性、本機引用檔存在、ZIP 完整性均已檢查。Chromium 禁止網址導覽，改用 set_content 載入實際頁面 DOM、站內 CSS 與 JS（省略遠端框架，資料庫模擬）；測試手機寬度 390px 下的統計、全選與離頁清空、手寫畫布、暫存字形、TTF 產出，以及新增書籍與章節、產生 EPUB、共享閱讀核心預覽。以 fontTools 開啟測試產出的 TTF 確認字元對應。正式網站外部框架與部署入口跳轉、實際 IndexedDB 交易、剪貼簿權限、長篇直書及複雜 EPUB/DOCX、備份還原、跨裝置與全部舊版功能尚未完成端到端驗收。先自行使用並備份重要資料。未部署，原始碼未 minify。
