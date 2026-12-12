'use strict';

/**
 * audit_asar.js — Antigravity 新版相容性唯讀稽核腳本（供 upgrade-antigravity-zh-tw Skill 使用）
 *
 * 功能：
 * 1. 自動尋找本機 Antigravity 的 resources/app.asar（優先讀取 app.asar.bak 原版備份）
 * 2. 讀取 Antigravity 內建 package.json 版本並與本專案 package.json 比對
 * 3. 在記憶體中乾跑（dry-run）所有修補規則，並於暫存目錄執行 node --check 語法驗證
 * 4. 掃描 dist 目錄下的 .js 檔案中尚未列入修補清單但含 Electron 原生 UI API 的新檔案
 * 5. 統計目前 dicts/*.json 詞條數，方便同步更新 README.md 與 docs/index.html
 */

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const child_process = require('node:child_process');

function parseArgs(argv) {
    const opts = { installDir: '', asarPath: '', repoRoot: '', useLive: false };
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === '--use-live') opts.useLive = true;
        else if (arg === '--install-dir' && argv[i + 1]) opts.installDir = argv[++i];
        else if (arg.startsWith('--install-dir=')) opts.installDir = arg.slice('--install-dir='.length);
        else if (arg === '--asar' && argv[i + 1]) opts.asarPath = argv[++i];
        else if (arg.startsWith('--asar=')) opts.asarPath = arg.slice('--asar='.length);
        else if (arg === '--repo-root' && argv[i + 1]) opts.repoRoot = argv[++i];
        else if (arg.startsWith('--repo-root=')) opts.repoRoot = arg.slice('--repo-root='.length);
    }
    return opts;
}

function resolveRepoRoot(explicitRoot) {
    const candidates = [
        explicitRoot,
        process.env.ANTIGRAVITY_ZHTW_REPO,
        path.resolve(__dirname, '..', '..', '..', '..'),
        process.cwd(),
        path.join(process.cwd(), 'antigravity-zh-tw'),
        'D:\\AI-Project\\antigravity-test\\antigravity-zh-tw'
    ].filter(Boolean);
    for (const dir of candidates) {
        const resolved = path.resolve(dir);
        if (
            fs.existsSync(path.join(resolved, 'localization_engine.js')) &&
            fs.existsSync(path.join(resolved, 'src', 'asar_patcher.js'))
        ) {
            return resolved;
        }
    }
    throw new Error('找不到 antigravity-zh-tw 專案目錄，請加上 --repo-root "<專案路徑>"。');
}

const CLI_OPTS = parseArgs(process.argv.slice(2));
const REPO_ROOT = resolveRepoRoot(CLI_OPTS.repoRoot);
const { readAsarLayout } = require(path.join(REPO_ROOT, 'src', 'asar_patcher'));
const { buildModifierMap, readPackVersion } = require(path.join(REPO_ROOT, 'localization_engine'));

function getCandidateDirs(manualDir) {
    const dirs = [];
    if (manualDir) dirs.push(manualDir);
    if (process.platform === 'win32') {
        const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
        const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
        dirs.push(
            path.join(localAppData, 'Programs', 'antigravity'),
            path.join(localAppData, 'Programs', 'Antigravity'),
            path.join(programFiles, 'Antigravity'),
            path.join(programFiles, 'antigravity')
        );
    } else if (process.platform === 'darwin') {
        dirs.push(
            '/Applications/Antigravity.app',
            path.join(os.homedir(), 'Applications', 'Antigravity.app')
        );
    } else {
        dirs.push(
            '/opt/Antigravity',
            '/opt/antigravity',
            '/usr/share/antigravity',
            '/usr/lib/antigravity',
            path.join(os.homedir(), '.local', 'share', 'antigravity')
        );
    }
    return dirs;
}

function resolveResourcesDir(installDir) {
    const candidates = [
        path.join(installDir, 'resources'),
        path.join(installDir, 'Contents', 'Resources'),
        installDir
    ];
    for (const dir of candidates) {
        if (fs.existsSync(path.join(dir, 'app.asar')) || fs.existsSync(path.join(dir, 'app.asar.bak'))) {
            return dir;
        }
    }
    return '';
}

function resolveTargetAsar(opts) {
    if (opts.asarPath) {
        if (!fs.existsSync(opts.asarPath)) {
            throw new Error(`找不到指定的 ASAR 檔案: ${opts.asarPath}`);
        }
        return { asarPath: path.resolve(opts.asarPath), isBackup: opts.asarPath.endsWith('.bak') };
    }
    for (const dir of getCandidateDirs(opts.installDir)) {
        const resDir = resolveResourcesDir(dir);
        if (!resDir) continue;
        const bakPath = path.join(resDir, 'app.asar.bak');
        const livePath = path.join(resDir, 'app.asar');
        if (!opts.useLive && fs.existsSync(bakPath)) {
            return { asarPath: bakPath, isBackup: true };
        }
        if (fs.existsSync(livePath)) {
            return { asarPath: livePath, isBackup: false };
        }
    }
    throw new Error('無法自動偵測 Antigravity 安裝目錄，請加上 --install-dir "<目錄>" 或 --asar "<檔案路徑>"。');
}

function inspectDictionaries() {
    const dictsDir = path.join(REPO_ROOT, 'dicts');
    const stats = [];
    let total = 0;
    for (const file of fs.readdirSync(dictsDir).filter((f) => f.endsWith('.json')).sort()) {
        const obj = JSON.parse(fs.readFileSync(path.join(dictsDir, file), 'utf8'));
        const count = Object.keys(obj).length;
        total += count;
        stats.push({ file, count });
    }
    return { stats, total };
}

function main() {
    const opts = CLI_OPTS;
    const packVersion = readPackVersion() || '0.0.0';
    const { asarPath, isBackup } = resolveTargetAsar(opts);

    console.log('====== Antigravity 新版相容性稽核報告 (唯讀 Dry-Run) ======');
    console.log(`專案目錄: ${REPO_ROOT}`);
    console.log(`稽核檔案: ${asarPath} (${isBackup ? '官方原版備份 .bak' : '使用中 app.asar'})`);

    const layout = readAsarLayout(asarPath);
    let agVersion = '未知';
    const pkgEntry = layout.files.get('package.json');
    if (pkgEntry && pkgEntry.body) {
        try {
            const agPkg = JSON.parse(pkgEntry.body.toString('utf8'));
            agVersion = agPkg.version || '未知';
        } catch (_e) {}
    }

    console.log(`Antigravity 版本: ${agVersion}`);
    console.log(`目前套件版本:     ${packVersion}`);
    console.log('');

    const modifierMap = buildModifierMap();
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-zhtw-audit-'));
    let patchedCount = 0;
    let noChangeCount = 0;
    let missingCount = 0;
    let syntaxFailCount = 0;

    console.log('--- 修補目標檢查 ---');
    try {
        for (const [relPath, modifier] of modifierMap.entries()) {
            const entry = layout.files.get(relPath);
            if (!entry || !entry.body) {
                missingCount++;
                console.log(`[MISSING]     ${relPath}`);
                continue;
            }
            const origText = entry.body.toString('utf8');
            let nextText;
            try {
                nextText = modifier(origText);
            } catch (err) {
                syntaxFailCount++;
                console.log(`[PATCH_ERR]   ${relPath} -> ${err.message}`);
                continue;
            }
            if (nextText === origText) {
                noChangeCount++;
                console.log(`[NO_CHANGE]   ${relPath}`);
                continue;
            }

            const checkPath = path.join(tmpDir, relPath.replace(/[\\/]/g, '__'));
            fs.writeFileSync(checkPath, nextText, 'utf8');
            const res = child_process.spawnSync(process.execPath, ['--check', checkPath], {
                encoding: 'utf8',
                windowsHide: true
            });
            if (res.status !== 0) {
                syntaxFailCount++;
                console.log(`[SYNTAX_FAIL] ${relPath} -> ${(res.stderr || '').trim()}`);
            } else {
                patchedCount++;
                console.log(`[PATCHED/OK]  ${relPath}`);
            }
        }
    } finally {
        try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_e) {}
    }

    console.log('');
    console.log(`修補總結: 通過 ${patchedCount} / 無變動 ${noChangeCount} / 缺失 ${missingCount} / 失敗 ${syntaxFailCount}`);

    // Scan uncovered dist/**/*.js files with Electron native UI APIs
    const uiApiRegex = /\b(?:Menu\.buildFromTemplate|new\s+(?:electron_1\.)?Tray|showMessageBox|showErrorBox|new\s+(?:electron_1\.)?Notification|setToolTip)\b/;
    const uncoveredUiFiles = [];
    for (const [relPath, entry] of layout.files.entries()) {
        if (!/^dist\/.*\.js$/i.test(relPath)) continue;
        if (/^dist\/__mocks__\//i.test(relPath)) continue;
        if (modifierMap.has(relPath)) continue;
        if (!entry || !entry.body) continue;
        const text = entry.body.toString('utf8');
        if (uiApiRegex.test(text)) {
            uncoveredUiFiles.push(relPath);
        }
    }

    console.log('');
    console.log('--- 尚未列入修補清單但含 Electron 原生 UI API 的 dist/**/*.js ---');
    if (uncoveredUiFiles.length === 0) {
        console.log('(無新增候選檔案)');
    } else {
        for (const f of uncoveredUiFiles.sort()) {
            console.log(`- ${f}`);
        }
    }

    const { stats, total } = inspectDictionaries();
    console.log('');
    console.log(`--- 目前臺灣繁體中文詞典統計（總計 ${total} 筆） ---`);
    for (const item of stats) {
        console.log(`- dicts/${item.file}: ${item.count}`);
    }

    if (missingCount > 0 || syntaxFailCount > 0) {
        process.exitCode = 1;
    }
}

try {
    main();
} catch (err) {
    console.error(`[錯誤] ${err.message}`);
    process.exit(1);
}
