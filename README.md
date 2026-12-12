<div align="center">

# Antigravity 臺灣繁體中文套件 (`antigravity-zh-tw`)

**專為 Antigravity 2.40.0+ 打造的純臺灣繁體中文（`zh-TW`）在地化套件**  
零外部套件相依・免重啟繁中／英文即時切換・SHA-256 驗證線上自更新・一鍵還原官方原版

[![Latest Release](https://img.shields.io/github/v/release/mathisart/antigravity-zh-tw?label=最新版本&color=2563eb)](https://github.com/mathisart/antigravity-zh-tw/releases/latest)
[![Antigravity](https://img.shields.io/badge/Antigravity-2.40.0%2B-0ea5e9)](https://github.com/mathisart/antigravity-zh-tw)
[![Node.js](https://img.shields.io/badge/Node.js-18%20LTS%2B-22c55e)](https://nodejs.org/)
[![Tests](https://github.com/mathisart/antigravity-zh-tw/actions/workflows/tests.yml/badge.svg)](https://github.com/mathisart/antigravity-zh-tw/actions/workflows/tests.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-f59e0b.svg)](LICENSE)

<h3>
  <a href="https://mathisart.github.io/antigravity-zh-tw/">🌐 開啟互動式安裝導引網頁</a>
  &nbsp;·&nbsp;
  <a href="https://github.com/mathisart/antigravity-zh-tw/releases/latest">📦 下載最新版套件</a>
  &nbsp;·&nbsp;
  <a href="https://github.com/mathisart/antigravity-zh-tw/issues">🐛 回報問題</a>
</h3>

</div>

---

## 簡介

`antigravity-zh-tw` 全面採用**臺灣慣用資訊工程術語**（例如：伺服器、預設、設定、檔案、資料夾、視窗、外掛、快速鍵、剪貼簿、系統匣、終端機、權限、登入等），提供純 Node.js 原生打包的在地化引擎，免 `npm install` 即可於 **Windows / macOS / Linux** 跨平台套用。

> 本專案改編自開源 MIT 專案 [qqxpee/antigravity2-cn](https://github.com/qqxpee/antigravity2-cn)，精簡為純臺灣繁體中文架構、移除 `proxy_config` DLL 注入機制，並針對 **Antigravity 2.40.0+** 進行實測相容與新功能補全。

---

## 核心特色

- **純臺灣繁體中文與在地化術語**：內建 6 個分類詞典共 **5,976 筆**詞條，並搭配 `npm run check:dicts` 自動化檢查，嚴格杜絕簡體殘留與非臺灣慣用語。
- **全面適配 Antigravity 2.40.0+**：
  - 完整涵蓋主介面、原生選單列、右鍵選單、系統匣、更新對話框、側邊伴生面板（Sidecar）、遠端 SSH／WSL 與安全對話框。
  - 新增 **2.40.0 桌面代理（Computer Use）** 系統匣控制選單與桌面通知中文化。
  - 支援 **2.40.0** 重構後的系統匣執行中代理計數（`formatRunningAgentsLabel`）與純動態 Logo 載入頁。
- **免重啟即時切換語言**：安裝後可隨時在 **「設定 → 應用程式設定」** 或頂部選單 **「說明 → 語言與繁體中文化 (zh-TW)」** 於 **繁體中文（臺灣）** 與 **English (Original)** 之間即時切換。
- **零外部套件相依**：不需執行 `npm install`，只要本機已安裝 **Node.js 18 LTS 以上** 即可直接套用。
- **多重安全與復原保護**：
  - 僅針對白名單內的 `app.asar` 檔案進行修補，套用前執行結構完整性與 `node --check` 語法預檢。
  - 自動備份官方原版 `app.asar.bak`，隨時可一鍵完整還原。
  - 內建白畫面安全模式熔斷機制，確保不影響應用程式正常開啟。
  - 預設更新原則為「僅手動檢查」（零背景連線）；線上更新綁定本專案 GitHub Releases，並驗證檔案級 SHA-256 與保留 `.backup_prev` 供一鍵復原。

---

## 詞典涵蓋統計

| 詞典檔案 | 涵蓋範圍 | 詞條數 |
| :--- | :--- | :---: |
| [`dicts/page_main.json`](dicts/page_main.json) | 主工作區、對話、代理工作流、通知與操作提示 | 4,259 |
| [`dicts/page_settings.json`](dicts/page_settings.json) | 應用程式設定、模型與安全性偏好 | 766 |
| [`dicts/page_mcp_knowledge.json`](dicts/page_mcp_knowledge.json) | MCP 伺服器、外掛、技能與知識庫介面 | 423 |
| [`dicts/common.json`](dicts/common.json) | 通用按鈕、狀態標籤、時間與系統詞彙 | 355 |
| [`dicts/menu_nav.json`](dicts/menu_nav.json) | 原生選單列、右鍵選單、系統匣與導覽項目 | 106 |
| [`dicts/page_agents.json`](dicts/page_agents.json) | 代理管理、Computer Use 桌面代理與狀態視圖 | 67 |
| **總計** | **6 個臺灣繁體中文分類詞典** | **5,976** |

---

## 系統需求

| 項目 | 需求 | 備註 |
| :--- | :--- | :--- |
| **Antigravity** | **2.40.0 以上版本** | 請先完成官方主程式安裝 |
| **Node.js** | **18 LTS 以上版本** | 前往 [nodejs.org](https://nodejs.org/) 下載；可執行 `node -v` 確認 |
| **作業系統** | Windows 10/11、macOS、Linux | 跨平台支援，不需執行 `npm install` |

---

## 快速安裝指南

> 💡 想要圖文引導、自動偵測作業系統與互動式指令產生器？請直接開啟 **[互動式安裝導引網頁](https://mathisart.github.io/antigravity-zh-tw/)**！

### 步驟 1：取得套件並放置於固定資料夾

請透過下列任一方式下載本專案，並放置於**固定目錄**（例如 `D:\antigravity-zh-tw` 或 `~/antigravity-zh-tw`，避免置於系統暫存或容易被清理的「下載」資料夾，以利後續線上更新與自動恢復）：

- **方式 A（推薦新手）**：前往 [GitHub Releases 最新版本](https://github.com/mathisart/antigravity-zh-tw/releases/latest) 下載 `antigravity-zh-tw-*.zip` 並解壓縮。
- **方式 B（使用 Git）**：
  ```bash
  git clone https://github.com/mathisart/antigravity-zh-tw.git
  cd antigravity-zh-tw
  ```

### 步驟 2：依作業系統執行安裝

#### Windows

1. 直接雙擊資料夾內的 **`install_win.bat`**（若 Antigravity 安裝於受系統保護目錄如 `Program Files`，請按右鍵選擇「以系統管理員身分執行」）。
2. 在互動選單輸入選項並按 `Enter`：
   - **`[1]`** 安裝臺灣繁體中文化（預設，直接按 `Enter` 即可）
   - **`[2]`** 移除繁體中文化，還原官方原版英文
3. 工具會自動偵測 Antigravity 路徑、暫時關閉並於套用後重新啟動應用程式。

#### macOS

於終端機切換至套件資料夾後執行：

```bash
chmod +x install_mac.command
./install_mac.command
```

> ⚠️ **macOS 權限提示**：修改 `/Applications/Antigravity.app` 需要管理員密碼（`sudo`）。若系統阻擋寫入應用程式目錄，請前往 **「系統設定 → 隱私權與安全性 → App 管理」** 授權您使用的終端機，完全結束終端機後重新開啟再執行。

#### Linux

於終端機切換至套件資料夾後執行：

```bash
chmod +x install_linux.sh
./install_linux.sh
```

> 若 Antigravity 安裝於系統目錄（如 `/opt/Antigravity` 或 `/usr/share/antigravity`），請改用 `sudo ./install_linux.sh` 執行。

---

## 進階指令列用法（CLI）

除了互動式安裝腳本外，也可直接使用 `node localization_engine.js` 進行精細控制：

```powershell
# 套用臺灣繁體中文化
node localization_engine.js

# 開啟互動式選單（安裝 / 還原）
node localization_engine.js --interactive

# 移除繁體中文化並還原官方原版英文
node localization_engine.js --restore

# 手動指定 Antigravity 安裝目錄
node localization_engine.js --install-dir "C:\Users\<使用者>\AppData\Local\Programs\antigravity"

# 設定品牌標題顯示模式（english 預設 / hidden 隱藏 / translated 翻譯）
node localization_engine.js --brand-title english

# 套用時不自動關閉或重啟 Antigravity（請先自行完全關閉程式）
node localization_engine.js --no-kill

# 檢視目前套件版本
node localization_engine.js --version
```

### Windows 官方更新後狀態檢查與修復

若 Antigravity 官方自動更新覆寫了 `app.asar`，可使用內建檢查腳本快速確認並重新套用：

```powershell
# 僅檢查目前中文化狀態
node scripts/ensure_localized.js

# 若偵測為原版且程式未執行，自動重新套用繁體中文
node scripts/ensure_localized.js --fix

# 自動修復後直接啟動 Antigravity
node scripts/ensure_localized.js --fix --launch
```

---

## 語言即時切換與線上自更新

安裝完成後，開啟 Antigravity 並前往 **「設定 → 應用程式設定」**，即可使用 **「語言與繁體中文化 (Antigravity zh-TW)」** 控制卡片（亦可從頂部選單 **「說明 → 語言與繁體中文化 (zh-TW)」** 切換）：

- **免重啟切換**：隨時在「繁體中文（臺灣）」與「English (Original)」間切換，不需重開視窗。
- **零背景聯網**：預設更新原則為 **僅手動檢查**，不會在背景偷偷連線。
- **安全自更新**：點擊 **「檢查更新」** 或 **「下載並更新」** 時，會從 `https://github.com/mathisart/antigravity-zh-tw/releases/latest/download/` 取得 `manifest.json` 與 `runtime-bundle.json.gz`，完成檔案級 SHA-256 與語法檢查後原子化更新，並自動保留 `.backup_prev` 供一鍵復原。

---

## 常見問題（FAQ）

<details>
<summary><strong>1. 執行時提示找不到 Node.js 或版本過舊？</strong></summary>

請前往 [Node.js 官網](https://nodejs.org/) 下載並安裝 **18 LTS 以上版本**。安裝完成後請重新開啟終端機視窗，輸入 `node -v` 確認輸出版本號（例如 `v22.x.x`）後再重新執行安裝腳本。
</details>

<details>
<summary><strong>2. Windows 顯示「目標目錄無法寫入」或權限不足？</strong></summary>

請先確認 Antigravity 已完全關閉（包含右下角系統匣圖示），再對 `install_win.bat` 按右鍵選擇 **「以系統管理員身分執行」**；若 Antigravity 安裝在自訂資料夾，請加上 `--install-dir "<路徑>"` 指定位置。
</details>

<details>
<summary><strong>3. Antigravity 官方更新後變回英文介面怎麼辦？</strong></summary>

官方更新會覆寫新的 `app.asar`。只要重新雙擊 `install_win.bat`（或執行 `./install_mac.command`、`./install_linux.sh`），或在 Windows 執行 `node scripts/ensure_localized.js --fix`，即可在數秒內恢復繁體中文。
</details>

<details>
<summary><strong>4. 如何完整移除並還原官方原版？</strong></summary>

執行安裝腳本並選擇 **`[2] 移除繁體中文化，還原官方原版英文`**，或直接執行指令 `node localization_engine.js --restore`，即可透過安裝時自動建立的 `app.asar.bak` 完整還原。
</details>

---

## 儲存庫維護與發佈流程

本專案已整合 GitHub Actions（[`.github/workflows/tests.yml`](.github/workflows/tests.yml) 與 [`.github/workflows/release.yml`](.github/workflows/release.yml)）：

1. 更新 [`package.json`](package.json) 的 `version`（例如 `2.40.0_002`）。
2. 於本機執行完整檢查與回歸測試：
   ```bash
   npm run check:syntax
   npm run check:dicts
   npm test
   ```
3. 提交變更並推送對應版本 tag（例如 `v2.40.0_002`）：
   ```bash
   git tag v2.40.0_002
   git push origin main --tags
   ```
4. GitHub Actions 會自動驗證測試，並於 GitHub Releases 發佈 `manifest.json`、`runtime-bundle.json.gz` 與原始碼壓縮檔 `antigravity-zh-tw-<version>.zip`。

---

## 專案結構

```text
antigravity-zh-tw/
├── dicts/                    # 6 個臺灣繁體中文分類詞典（共 5,976 筆詞條）
├── docs/                     # 互動式安裝導引網頁（GitHub Pages）
├── scripts/                  # 語法檢查、詞典檢查、打包發佈、自更新與修復腳本
├── src/                      # ASAR 修補器、主程序修補、預載執行期與網路傳輸模組
├── tests/                    # Node.js 內建回歸測試套件
├── localization_engine.js    # 跨平台在地化核心引擎
├── install_win.bat           # Windows 一鍵互動安裝／還原腳本
├── install_mac.command       # macOS 一鍵互動安裝／還原腳本
└── install_linux.sh          # Linux 一鍵互動安裝／還原腳本
```

---

## 授權與致謝

本專案採用 **[MIT License](LICENSE)** 授權開源：

- 原始架構與詞典基礎來自 **[qqxpee/antigravity2-cn](https://github.com/qqxpee/antigravity2-cn)**（MIT License, Copyright (c) 2026 qqxpee）。
- 臺灣繁體中文專屬化重構、安裝導引與 Antigravity 2.40.0+ 適配維護：Copyright (c) 2026 [mathisart](https://github.com/mathisart)。

> 本專案僅包含在地化工具與詞典，不含任何 Antigravity 官方二進位檔或 `app.asar` 資源。
