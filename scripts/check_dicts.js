'use strict';

/**
 * check_dicts.js — 臺灣繁體中文（zh-TW）詞典品質與資訊術語檢查工具
 *
 * 檢查項目：
 * 1. 所有 dicts/*.json 皆為合法 JSON 純物件，且值為非空字串
 * 2. 跨檔案無重複鍵值（含標準化比對）
 * 3. 不得夾帶簡體專用字
 * 4. 符合臺灣慣用資訊術語（依據臺灣資訊工程術語慣例、Apple / Google / Microsoft / VS Code zh-TW 規範）
 * 5. 不得偷渡外部網址或腳本注入內容
 */

const fs = require('node:fs');
const path = require('node:path');

const DICTS_DIR = path.join(__dirname, '..', 'dicts');

// 簡體專用字（不得出現在臺灣繁體中文詞典中）
const STRICT_SC_CHARS_REGEX = /[们这来个时后会里为么没现让着给从还进种开实长见问间样动体机设浏账终资访对划专码并请与库发图级联议点线网链户显关选编辑删复贴换缩书签记录数调页栏项状态错确择寻检视载执将组储虚词阅围离频计认产单条仓价协约织缝触凭诊无据]/;

// 中國大陸／非臺灣習慣資訊用語黑名單
const FORBIDDEN_TW_TERMS = [
    '智能體', '代碼', '文檔', '賬號', '賬戶', '帳號', '應用程序', '自定義', '默認', '剪貼板',
    '設置', '窗口', '插件', '快捷鍵', '控制台', '拆分', '檔案資源管理器', '訪達',
    '全局', '腳本', '日誌', '打開', '開啓', '添加', '刷新', '本地', '遠程', '會話', '標籤頁',
    '啓', '爲', '錄制', '複制', '訂制', '髮送', '漢化',
    '許可權', '登錄', '發送', '反饋', '視圖', '滾動', '函數', '禁用', '重置', '拖拽',
    '拖動', '沙盒', '佈局', '構建', '令牌', '重命名', '超時', '音頻', '視頻', '縮略圖',
    '選中', '聯繫', '導入', '導出', '菜單', '實例', '後台', '域名', '只讀', '組件',
    '副本', '套餐', '頭像', '查找', '字符', '二進制', '網關', '進程', '隊列', '字體',
    '二維碼', '白名單', '黑名單', '彈窗', '粘貼', '告警', '回調', '鉤子', '網頁端',
    '桌面端', '移動端', '倉庫', '置頂', '歸檔', '流式', '導航', '共享', '站點', '排查',
    '選項卡', '交付件', '小部件', '內聯', '枚舉', '提示框', '主目錄', '全域性',
    '產物', '身份', '訪問', '獲取', '保存', '列表', '批准', '審批', '替換', '雙擊',
    '單擊', '拉取請求', '當前', '“', '”', '‘', '’',
    '定時任務', '定時器', '並行', '完全完成', '發佈',
    '數據', '服務器', '客戶端', '內存', '軟件', '硬件', '鼠標', '網絡',
    '打印', '兼容', '克隆', '字節', '元數據', '憑據', '密鑰', '證書',
    '光標', '回車', '支持', '質量', '正則表達式', '佔位符', '通配符',
    '線程', '異步', '報錯', '調試', '簡歷', '博客', '在線', '緩存',
    '計算機', '缺省', '字節碼', '激光', '分辨率', '句柄', '指針', '類庫',
    '的時候', '賦能', '抓手', '閉環', '底層邏輯', '頂層設計', '降本增效',
    '組合拳', '賽道', '認知躍遷', '能力沉澱', '拉通', '全鏈路', '進度條',
    '復選框', '單選框', '滑塊', '下拉框', '彈出框', '自動補全', '加粗',
    '下劃線', '刪除線', '縮進', '截屏', '錄屏',
    '工作空間', '查看', '內核', '助力', '異常退出',
    '渲染', '哈希', '遍歷', '鏈表', '套接字', '疊代', '命令行', '硅'
];

const FORBIDDEN_TW_REGEXES = [
    [/終端(?!機)/, '終端（請改用「終端機」）'],
    [/工作流(?!程)/, '工作流（請改用「工作流程」）'],
    [/虛擬機(?!器)/, '虛擬機（請改用「虛擬機器」）'],
    [/時間戳(?!記)/, '時間戳（請改用「時間戳記」）'],
    [/(?<!版面)配置/, '配置（請改用「設定」）'],
    [/(?<!圓)餅圖/, '餅圖（請改用「圓餅圖」）'],
    [/(?<!最)高級(?!別)/, '高級（請改用「進階」）'],
    [/(?<!連)字號/, '字號（請改用「字級」）'],
    [/全屏(?!障)/, '全屏（請改用「全螢幕」）'],
    [/並發(?!布|佈)/, '並發（請改用「同時／並行」）'],
    [/(?<!已)更改/, '更改（請改用「變更」）'],
    [/進行(?:分析|修改|優化|配置|管理|分享|登入|建構|操作)/, '「進行 + 動詞」（請直接使用動詞）'],
    [/[。，！？：；][^\S\r\n]+[\u4e00-\u9fff]/, '全形標點後不應加半形空白再接中文']
];

function normalizeText(text) {
    if (!text) return '';
    return text
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/[‘’]/g, "'")
        .replace(/[“”]/g, '"')
        .replace(/…/g, '...');
}

function checkDicts(dictsDir = DICTS_DIR) {
    let hasError = false;

    if (!fs.existsSync(dictsDir)) {
        console.error(`[錯誤] 找不到詞典目錄: ${dictsDir}`);
        return false;
    }

    const files = fs.readdirSync(dictsDir).filter(f => f.endsWith('.json')).sort();
    if (files.length === 0) {
        console.error(`[錯誤] 詞典目錄內沒有任何 .json 檔案: ${dictsDir}`);
        return false;
    }

    const seenExact = new Map();
    const seenNormalized = new Map();
    let totalEntries = 0;

    for (const file of files) {
        const filePath = path.join(dictsDir, file);
        let data;
        try {
            data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        } catch (err) {
            console.error(`[錯誤] 無法解析 JSON (${file}): ${err.message}`);
            hasError = true;
            continue;
        }

        if (!data || typeof data !== 'object' || Array.isArray(data)) {
            console.error(`[錯誤] ${file} 根節點必須為純物件。`);
            hasError = true;
            continue;
        }

        const keys = Object.keys(data);
        totalEntries += keys.length;

        for (const key of keys) {
            const val = data[key];
            if (typeof val !== 'string' || val.trim() === '') {
                console.error(`[錯誤] ${file} 鍵值 "${key}" 的譯文無效或為空。`);
                hasError = true;
                continue;
            }

            if (seenExact.has(key)) {
                console.error(`[錯誤] 重複鍵值 "${key}" 同時出現在 ${seenExact.get(key)} 與 ${file}。`);
                hasError = true;
            } else {
                seenExact.set(key, file);
            }

            const normKey = normalizeText(key);
            if (seenNormalized.has(normKey) && seenNormalized.get(normKey).key !== key) {
                const prev = seenNormalized.get(normKey);
                console.error(`[錯誤] 標準化重複鍵值 "${key}" (${file}) 與 "${prev.key}" (${prev.file})。`);
                hasError = true;
            } else {
                seenNormalized.set(normKey, { key, file });
            }

            if (/<script|javascript:|onerror=|onload=/i.test(val)) {
                console.error(`[錯誤] ${file} 偵測到不安全字串 "${key}": "${val}"`);
                hasError = true;
            }

            if (/https?:\/\//i.test(val) && !/https?:\/\//i.test(key)) {
                console.error(`[錯誤] ${file} 譯文偷渡未出現於原文的網址 "${key}": "${val}"`);
                hasError = true;
            }

            const scMatch = val.match(STRICT_SC_CHARS_REGEX);
            if (scMatch) {
                console.error(`[錯誤] ${file} 偵測到簡體字 '${scMatch[0]}'（"${key}" => "${val}"）`);
                hasError = true;
            }

            for (const badTerm of FORBIDDEN_TW_TERMS) {
                if (val.includes(badTerm)) {
                    console.error(`[錯誤] ${file} 偵測到非臺灣慣用語 '${badTerm}'（"${key}" => "${val}"）`);
                    hasError = true;
                }
            }

            for (const [regex, desc] of FORBIDDEN_TW_REGEXES) {
                if (regex.test(val)) {
                    console.error(`[錯誤] ${file} 偵測到非臺灣慣用句型 ${desc}（"${key}" => "${val}"）`);
                    hasError = true;
                }
            }
        }
    }

    if (hasError) {
        console.error('[失敗] 詞典品質與臺灣術語檢查未通過。');
        return false;
    }

    console.log(`[通過] ${files.length} 個臺灣繁體中文詞典檔（共 ${totalEntries} 筆詞條）全數通過檢查！`);
    return true;
}

if (require.main === module) {
    const ok = checkDicts();
    process.exit(ok ? 0 : 1);
}

module.exports = {
    STRICT_SC_CHARS_REGEX,
    FORBIDDEN_TW_TERMS,
    FORBIDDEN_TW_REGEXES,
    checkDicts
};
