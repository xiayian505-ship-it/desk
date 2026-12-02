# 慢慢製書室

部署：將完整 `book/` 目錄放到 `desk.stillnessbyslowly.com` 的網站根目錄。
首頁：`https://desk.stillnessbyslowly.com/book/index.html`。

## 舊版入口

`index_data.js` 的 `legacy_tools` 已填入使用者提供的三個原公開網址、慢慢造字 v1 及字數統計 v1 的部署網址。連結以新分頁開啟原址，不會搬動、改寫或載入舊版程式。日後新增入口可在此陣列管理；未填網址時只顯示工具名稱。

## 新增分類

1. 複製任一空白子頁，放入新的獨立目錄，修改 HTML 的 `data-book-page`、頁名、分享網址及內容區標籤。
2. 在 `index_data.js` 的 `categories` 新增對應 `id`、`title`、`page`；陣列順序就是導覽順序。
3. 在子頁 `book-content` 接入正式工具；工具可使用自己的 JS、CSS 及資料層。

每個頁面都共用主站導覽資料與外觀，點擊主標返回首頁。正式版頁面使用原生站內連結（同分頁），不是同頁 Tabs 控制器，因此不複製 SlowlyTabs 的邏輯。四個正式版頁面只有共同外框，內容完全留白，沒有副標、說明、假文字或尚未完成提示。

本站直接引用原藝術字網站的 responsive、Outline、Shine Text 共用資源；保留原品牌頁尾，沒有複製軍火庫零件。本站原始碼未壓縮。舊版專案、正式工具功能、上線部署均不在此次交付範圍內。
