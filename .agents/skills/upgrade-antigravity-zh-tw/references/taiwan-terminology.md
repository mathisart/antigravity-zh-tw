# 臺灣繁體中文（zh-TW）資訊術語快速對照

本規範與 `scripts/check_dicts.js` 同步。新增詞典條目時請嚴格遵守，避免簡體字或非臺灣慣用語導致檢查失敗。

## 常用資訊工程術語對照

| 英文 | 臺灣繁體中文（✅ 採用） | 禁用說法（❌ 避免） |
| :--- | :--- | :--- |
| Agent | 代理 | 智能體 |
| Code | 程式碼 | 代碼 |
| Document / Docs | 文件 | 文檔 |
| Account | 帳戶 | 帳號、賬號、賬戶 |
| Application | 應用程式 | 應用程序 |
| Default | 預設 | 默認、缺省 |
| Customize | 自訂 | 自定義、訂制 |
| Settings / Config | 設定 | 設置、配置 |
| Window | 視窗 | 窗口 |
| Plugin | 外掛 | 插件 |
| Shortcut | 快速鍵 | 快捷鍵 |
| Clipboard | 剪貼簿 | 剪貼板 |
| Terminal | 終端機 | 終端 |
| Command Line | 指令列 | 命令行 |
| Log | 紀錄／記錄檔 | 日誌 |
| Script | 腳本 → 避免使用，改用「指令碼」 | 腳本 |
| Local / Remote | 本機／遠端 | 本地／遠程 |
| Global | 全域 | 全局、全域性 |
| Server / Client | 伺服器／用戶端 | 服務器／客戶端 |
| Database / Data | 資料庫／資料 | 數據庫／數據 |
| Memory / Cache | 記憶體／快取 | 內存／緩存 |
| Permission | 權限 | 許可權 |
| Sign in / Log in | 登入 | 登錄 |
| Send | 傳送／送出 | 發送、髮送 |
| Refresh | 重新整理 | 刷新 |
| Open | 開啟 | 打開、開啓 |
| Add | 新增 | 添加 |
| Rename | 重新命名 | 重命名 |
| Save | 儲存 | 保存 |
| Search / Find | 搜尋／尋找 | 查找 |
| Replace | 取代 | 替換 |
| View | 檢視 | 查看、視圖 |
| List | 清單 | 列表 |
| Tab | 分頁 | 標籤頁、選項卡 |
| Menu | 選單 | 菜單 |
| Tooltip / Popup | 提示／快顯視窗 | 提示框、彈窗、彈出框 |
| Checkbox / Radio | 核取方塊／選項按鈕 | 復選框／單選框 |
| Workspace | 工作區 | 工作空間 |
| Repository | 儲存庫 | 倉庫 |
| Pull Request | 提取要求（或保留 PR） | 拉取請求 |
| Clone | 複製 | 克隆 |
| Build | 建置 | 構建 |
| Sandbox | 沙箱 | 沙盒 |
| Token / Credential | 權杖／認證資訊 | 令牌／憑據 |
| Key / Certificate | 金鑰／憑證 | 密鑰／證書 |
| Timeout | 逾時 | 超時 |
| Compatibility | 相容性 | 兼容性 |
| Support | 支援 | 支持 |
| Feedback | 意見回饋 | 反饋 |
| Workflow | 工作流程 | 工作流 |
| Virtual Machine | 虛擬機器 | 虛擬機 |
| Timestamp | 時間戳記 | 時間戳 |
| Full Screen | 全螢幕 | 全屏 |
| Change / Modify | 變更／修改 | 更改 |
| Release / Publish | 發行／發布 | 發佈 |
| Current | 目前 | 當前 |
| Click / Double-click | 按一下／按兩下 | 單擊／雙擊 |
| Drag | 拖曳 | 拖拽、拖動 |
| Scroll | 捲動 | 滾動 |
| Copy / Paste | 複製／貼上 | 複制／粘貼 |
| Export / Import | 匯出／匯入 | 導出／導入 |
| Font / Font Size | 字型／字級 | 字體／字號 |
| Advanced | 進階 | 高級 |
| Progress Bar | 進度列 | 進度條 |
| Screenshot | 螢幕擷圖 | 截屏 |

## 標點與句式規範
- 引號使用臺灣全形引號 **「」** 與 **『』**，禁用彎引號 `“”` / `‘’`。
- 全形標點（`，。！？：；`）後面**不可**加半形空白再接中文。
- 避免「進行 + 動詞」（例如用「分析」、「修改」、「管理」，而非「進行分析」、「進行修改」）。
- 絕不可夾帶任何簡體字（`check_dicts.js` 會以正則嚴格攔截）。
