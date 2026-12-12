# Antigravity 臺灣繁體中文套件 (`antigravity-zh-tw`)

專為 **Antigravity 2.40.0+** 打造的**臺灣繁體中文（`zh-TW`）**在地化套件，採用臺灣慣用資訊工程術語（例如：伺服器、預設、設定、檔案、資料夾、視窗、外掛、快速鍵、剪貼簿、系統匣、終端機、權限、登入等），並提供**零相依純 Node.js 原生打包**、**免重啟繁中／英文即時切換**與**線上自更新**功能。

> 本專案改編自開源 MIT 專案 [qqxpee/antigravity2-cn](https://github.com/qqxpee/antigravity2-cn)，精簡為純臺灣繁體中文架構、移除 `proxy_config` DLL 注入機制，並針對 **Antigravity 2.40.0** 進行實測相容與新功能補全。

---

## 核心特色

- **純臺灣繁體中文與在地化術語**：內建 6 個分類詞典共 **5,976 筆**詞條，並搭配 `npm run check:dicts` 嚴格把關，杜絕簡體殘留與非臺灣慣用語。
- **全面適配 Antigravity 2.40.0**：
  - 完整涵蓋主介面、原生選單列、右鍵選單、系統匣、更新對話框、側邊伴生面板（Sidecar）、遠端 SSH／WSL 與安全對話框。
  - 新增 **2.40.0 桌面代理（Computer Use）** 系統匣控制選單與桌面通知中文化。
  - 支援 **2.40.0** 重構後的系統匣執行中代理計數（`formatRunningAgentsLabel`）與純動態 Logo 載入頁。
- **免重啟即時切換語言**：安裝後可在「設定 → 應用程式設定」或頂部選單「說明 → 語言與繁體中文化 (zh-TW)」隨時在 **繁體中文（臺灣）** 與 **English (Original)** 之間即時切換。
- **零外部套件相依**：不需要執行 `npm install`，只要本機有 **Node.js 18 LTS 以上** 即可直接套用。
- **安全性與復原保護**：
  - 僅修改白名單內的 `app.asar` 檔案，套用前執行結構完整性與 `node --check` 語法驗證。
  - 自動保留官方原版備份 `app.asar.bak`，隨時可一鍵還原。
  - 內建白畫面安全模式熔斷機制，確保不影響正常開啟。
  - 預設更新原則為「僅手動檢查」（零背景連線）；線上更新綁定 `https://github.com/mathisart/antigravity-zh-tw/releases/latest/download/` 並進行檔案級 SHA-256 完整性驗證與上一版復原備份。

---

## 系統需求

- 已安裝 **Antigravity 2.40.0+**
- 已安裝 **[Node.js](https://nodejs.org/) 18 LTS 以上版本**

---

## 快速開始

### Windows

1. 下載或複製本儲存庫至固定資料夾（例如 `D:\antigravity-zh-tw`，避免放在容易被清理的下載或暫存目錄）。
2. 直接雙擊執行 **`install_win.bat`**，依照互動選單選擇：
   - `[1]` 安裝臺灣繁體中文化（預設）
   - `[2]` 移除繁體中文化，還原官方原版英文
3. 或使用指令列：
   ```powershell
   # 安裝繁體中文化
   node localization_engine.js

   # 還原官方英文原版
   node localization_engine.js --restore

   # 手動指定安裝路徑
   node localization_engine.js --install-dir "C:\Users\<使用者>\AppData\Local\Programs\antigravity"
   ```

### macOS

```bash
chmod +x install_mac.command
./install_mac.command
```

> 若 macOS 系統阻擋寫入 `/Applications/Antigravity.app`，請前往「系統設定 → 隱私權與安全性 → App 管理」授權目前使用的終端機，完全結束後重開再執行。

### Linux

```bash
chmod +x install_linux.sh
./install_linux.sh
```

---

## 線上自更新與發佈維護

### 一般使用者
安裝完成後，打開 Antigravity 的 **「設定 → 應用程式設定」** 即可看到 **「語言與繁體中文化 (Antigravity zh-TW)」** 控制卡片：
- 預設為 **僅手動檢查**（不會在背景聯網）。
- 點擊 **「檢查更新」** 或 **「下載並更新」** 時，會自動從 `https://github.com/mathisart/antigravity-zh-tw/releases/latest/download/` 取得 `manifest.json` 與 `runtime-bundle.json.gz`，驗證 SHA-256 與語法無誤後更新本機套件並保留 `.backup_prev` 供一鍵復原。

### 儲存庫維護者發佈新版（GitHub Actions）
本專案已內建 `.github/workflows/release.yml` 自動發佈流程：
1. 更新 `package.json` 的 `version`（例如 `2.40.0_002`）。
2. 執行本機檢查：
   ```bash
   npm run check:syntax
   npm run check:dicts
   npm test
   ```
3. 推送對應 tag（例如 `v2.40.0_002`）：
   ```bash
   git tag v2.40.0_002
   git push origin main --tags
   ```
4. GitHub Actions 會自動執行測試並於 GitHub Releases 發佈 `manifest.json`、`runtime-bundle.json.gz` 與原始碼壓縮檔。

---

## 授權與致謝

本專案採用 **[MIT License](LICENSE)** 授權開源：
- 原始架構與詞典基礎來自 **[qqxpee/antigravity2-cn](https://github.com/qqxpee/antigravity2-cn)**（MIT License, Copyright (c) 2026 qqxpee）。
- 臺灣繁體中文專屬化重構與 Antigravity 2.40.0 適配維護：Copyright (c) 2026 mathisart。

> 本專案僅包含在地化工具與詞典，不含任何 Antigravity 官方二進位檔或 `app.asar` 資源。
