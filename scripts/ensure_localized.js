'use strict';

/**
 * ensure_localized.js — Windows 啟動前檢查與官方更新後自動恢復工具
 *
 * 用法：
 *   node scripts/ensure_localized.js                 # 僅檢查並回報狀態
 *   node scripts/ensure_localized.js --fix           # 未中文化且應用程式未執行時自動重新套用
 *   node scripts/ensure_localized.js --fix --launch  # 自動修復後啟動 Antigravity
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const child_process = require('child_process');
const { readAsarLayout } = require('../src/asar_patcher');
const { isSafeLaunchArg, extractSafeLaunchArgsFromArgv } = require('../src/main_patches');

const ROOT = path.resolve(__dirname, '..');
const SIGNATURE_START = '/* --- ANTIGRAVITY ZH-TW LOCALIZATION START --- */';
const SIGNATURE_END = '/* --- ANTIGRAVITY ZH-TW LOCALIZATION END --- */';

const BRAND_TITLE_ALIASES = {
    english: 'english',
    en: 'english',
    default: 'english',
    hidden: 'hidden',
    hide: 'hidden',
    none: 'hidden',
    translated: 'translated',
    chinese: 'translated',
    zh: 'translated'
};

function createLogger() {
    return {
        log: (...args) => console.log(...args),
        error: (...args) => console.error(...args)
    };
}

function parseArgs(argv) {
    let fix = false;
    let launchApp = false;
    let installDir = null;
    let brandTitle = null;
    let afterUpdate = false;
    let parentPid = null;
    let preAsar = null;
    let installerPath = null;
    let relaunch = false;
    let forceReinject = false;
    let timeoutMs = 300000;
    let pollMs = 500;
    const launchArgs = [];
    const seenLaunchArgs = new Set();
    const passthrough = [];

    const readValue = (flag, idx) => {
        if (idx + 1 >= argv.length || !argv[idx + 1] || argv[idx + 1].startsWith('--')) {
            throw new Error(`${flag} 缺少有效的參數值！`);
        }
        return argv[idx + 1];
    };

    const addLaunchArg = (raw) => {
        const trimmed = String(raw || '').trim();
        if (!isSafeLaunchArg(trimmed)) {
            throw new Error(`--launch-arg 參數值不在安全允許清單內: ${trimmed}`);
        }
        if (!seenLaunchArgs.has(trimmed)) {
            seenLaunchArgs.add(trimmed);
            launchArgs.push(trimmed);
        }
    };

    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === '--fix') fix = true;
        else if (arg === '--launch') launchApp = true;
        else if (arg === '--after-update') afterUpdate = true;
        else if (arg === '--relaunch') relaunch = true;
        else if (arg === '--force-reinject') forceReinject = true;
        else if (arg === '--launch-arg') {
            if (i + 1 >= argv.length || !argv[i + 1]) throw new Error('--launch-arg 缺少有效的參數值！');
            addLaunchArg(argv[++i]);
        } else if (arg.startsWith('--launch-arg=')) {
            const val = arg.slice('--launch-arg='.length);
            if (!val) throw new Error('--launch-arg= 參數值不可為空！');
            addLaunchArg(val);
        } else if (arg === '--parent-pid') {
            const val = Number.parseInt(readValue('--parent-pid', i++), 10);
            if (!Number.isInteger(val) || val <= 0) throw new Error('--parent-pid 必須為正整數！');
            parentPid = val;
        } else if (arg === '--pre-asar') preAsar = readValue('--pre-asar', i++);
        else if (arg === '--installer') installerPath = readValue('--installer', i++);
        else if (arg === '--timeout-ms') {
            const val = Number.parseInt(readValue('--timeout-ms', i++), 10);
            if (!Number.isInteger(val) || val <= 0) throw new Error('--timeout-ms 必須為正整數！');
            timeoutMs = val;
        } else if (arg === '--poll-ms') {
            const val = Number.parseInt(readValue('--poll-ms', i++), 10);
            if (!Number.isInteger(val) || val < 50) throw new Error('--poll-ms 必須為 >= 50 的整數！');
            pollMs = val;
        } else if (arg === '--restore' || arg === '--huifu') {
            throw new Error('ensure_localized.js 不支援還原參數；如需移除繁體中文化，請直接執行 localization_engine.js --restore。');
        } else if (arg === '--install-dir') {
            installDir = readValue('--install-dir', i++);
        } else if (arg.startsWith('--install-dir=')) {
            installDir = arg.slice('--install-dir='.length);
            if (!installDir) throw new Error('--install-dir= 路徑不可為空！');
        } else if (arg === '--brand-title') {
            brandTitle = readValue('--brand-title', i++);
        } else if (arg.startsWith('--brand-title=')) {
            brandTitle = arg.slice('--brand-title='.length);
            if (!brandTitle) throw new Error('--brand-title= 參數值不可為空！');
        } else {
            passthrough.push(arg);
        }
    }

    if (brandTitle !== null) {
        const normalizedBrand = BRAND_TITLE_ALIASES[brandTitle.toLowerCase()];
        if (!normalizedBrand) {
            throw new Error(`無法識別 --brand-title 參數值 "${brandTitle}"（支援 english / hidden / translated）。`);
        }
        brandTitle = normalizedBrand;
    }

    return {
        fix,
        launch: launchApp,
        installDir,
        brandTitle,
        afterUpdate,
        parentPid,
        preAsar,
        installerPath,
        relaunch,
        forceReinject,
        launchArgs,
        timeoutMs,
        pollMs,
        passthrough
    };
}

function normalizeInstallDir(rawDir) {
    if (!rawDir) return null;
    let resolved = path.resolve(rawDir);
    if (fs.existsSync(resolved) && fs.statSync(resolved).isFile() && /app\.asar$/i.test(resolved)) {
        resolved = path.dirname(resolved);
    }
    if (/[\\/]resources$/i.test(resolved) && fs.existsSync(path.join(resolved, 'app.asar'))) {
        resolved = path.dirname(resolved);
    }
    return resolved;
}

function hasResources(dir) {
    return !!dir && fs.existsSync(path.join(dir, 'resources', 'app.asar'));
}

function cleanRegistryIconPath(rawValue) {
    let v = String(rawValue || '').trim().replace(/,\s*-?\d+\s*$/, '').trim().replace(/^"|"$/g, '').trim();
    if (/\.exe$/i.test(v)) v = path.dirname(v);
    return v;
}

function detectInstallDir(manualDir, execFileSyncFn = child_process.execFileSync) {
    if (manualDir) {
        const normalized = normalizeInstallDir(manualDir);
        if (!normalized || !hasResources(normalized)) {
            throw new Error(`手動指定的安裝目錄無效或找不到 resources\\app.asar: ${manualDir}`);
        }
        return normalized;
    }

    const candidates = [];
    const seen = new Set();
    const addCandidate = (candidate) => {
        if (!candidate) return;
        const normalized = normalizeInstallDir(candidate);
        if (!normalized) return;
        const key = normalized.toLowerCase();
        if (!seen.has(key)) { seen.add(key); candidates.push(normalized); }
    };

    addCandidate(process.env.ANTIGRAVITY_INSTALL_DIR);
    addCandidate(process.env.ANTIGRAVITY_HOME);

    for (const root of [
        'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
        'HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
        'HKLM\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall'
    ]) {
        try {
            const out = execFileSyncFn('cmd', ['/d', '/u', '/c', `reg query "${root}" /s /f Antigravity /d`], { encoding: 'utf16le', stdio: 'pipe', timeout: 5000, windowsHide: true });
            for (const line of String(out || '').split(/\r?\n/)) {
                const m = line.match(/^\s*(InstallLocation|DisplayIcon)\s+REG_\w+\s+(.+)$/i);
                if (m) addCandidate(cleanRegistryIconPath(m[2]));
            }
        } catch (_e) {}
    }

    if (process.env.ProgramFiles) addCandidate(path.join(process.env.ProgramFiles, 'Antigravity'));
    if (process.env['ProgramFiles(x86)']) addCandidate(path.join(process.env['ProgramFiles(x86)'], 'Antigravity'));
    if (process.env.LOCALAPPDATA) addCandidate(path.join(process.env.LOCALAPPDATA, 'Programs', 'antigravity'));
    for (const drive of ['C', 'D', 'E', 'F']) {
        addCandidate(`${drive}:\\Programs\\Antigravity`);
        addCandidate(`${drive}:\\Antigravity`);
    }

    for (const candidate of candidates) {
        if (hasResources(candidate)) return candidate;
    }
    return null;
}

function isRunning(installDir, execFileSyncFn = child_process.execFileSync) {
    const targetDir = path.resolve(installDir).toLowerCase();
    try {
        const out = execFileSyncFn(
            'powershell',
            ['-NoProfile', '-Command', "Get-CimInstance Win32_Process -Filter \"Name='Antigravity.exe'\" | Select-Object -ExpandProperty ExecutablePath"],
            { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 5000, windowsHide: true }
        );
        for (const line of String(out || '').split(/\r?\n/)) {
            const exe = line.trim();
            if (exe && path.dirname(path.resolve(exe)).toLowerCase() === targetDir) return true;
        }
        return false;
    } catch (_e) {
        const out = execFileSyncFn('tasklist', ['/fi', 'imagename eq Antigravity.exe', '/nh'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 5000, windowsHide: true });
        return String(out || '').toLowerCase().includes('antigravity.exe');
    }
}

function isLocalized(asarPath) {
    try {
        const buf = fs.readFileSync(asarPath);
        return buf.indexOf(Buffer.from(SIGNATURE_START, 'utf8')) !== -1;
    } catch (_e) {
        return false;
    }
}

function getPrefsFilePath() {
    const baseDir = process.env.APPDATA || process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(baseDir, 'Antigravity', 'localization-prefs.json');
}

function loadLocalizationPref(installDir) {
    try {
        const prefsPath = getPrefsFilePath();
        if (!fs.existsSync(prefsPath)) return null;
        const raw = JSON.parse(fs.readFileSync(prefsPath, 'utf8'));
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
        const entry = raw[path.resolve(installDir).toLowerCase()];
        if (!entry || typeof entry !== 'object') return null;
        return {
            locale: entry.locale === 'en' ? 'en' : 'zh-TW',
            brandTitle: BRAND_TITLE_ALIASES[String(entry.brandTitle || '').toLowerCase()] || 'english',
            updatePolicy: ['manual', 'notify', 'auto'].includes(entry.updatePolicy) ? entry.updatePolicy : 'manual',
            updateChannel: ['auto', 'mirror', 'proxy', 'direct'].includes(entry.updateChannel) ? entry.updateChannel : 'auto',
            updateMirrorUrl: typeof entry.updateMirrorUrl === 'string' ? entry.updateMirrorUrl : '',
            updateProxyUrl: typeof entry.updateProxyUrl === 'string' ? entry.updateProxyUrl : ''
        };
    } catch (_e) {
        return null;
    }
}

function saveLocalizationPref(installDir, pref) {
    try {
        const prefsPath = getPrefsFilePath();
        let data = {};
        if (fs.existsSync(prefsPath)) {
            const raw = JSON.parse(fs.readFileSync(prefsPath, 'utf8'));
            if (raw && typeof raw === 'object' && !Array.isArray(raw)) data = raw;
        }
        const key = path.resolve(installDir).toLowerCase();
        const prev = data[key] && typeof data[key] === 'object' ? data[key] : {};
        data[key] = {
            ...prev,
            locale: pref && pref.locale === 'en' ? 'en' : (prev.locale === 'en' ? 'en' : 'zh-TW'),
            brandTitle: String((pref && pref.brandTitle) || prev.brandTitle || 'english'),
            repoRoot: ROOT,
            nodePath: process.execPath,
            updatedAt: new Date().toISOString()
        };
        fs.mkdirSync(path.dirname(prefsPath), { recursive: true });
        fs.writeFileSync(prefsPath, JSON.stringify(data, null, 2), 'utf8');
    } catch (_e) {}
}

function resolveEffectivePrefs({ parsed, installDir }) {
    const saved = loadLocalizationPref(installDir);
    return {
        locale: saved ? saved.locale : 'zh-TW',
        brandTitle: parsed.brandTitle !== null ? parsed.brandTitle : (saved ? saved.brandTitle : 'english'),
        updatePolicy: saved ? saved.updatePolicy : 'manual',
        inherited: Boolean(saved)
    };
}

function pendingUpdate() {
    const dir = process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'antigravity-updater', 'pending');
    return dir && fs.existsSync(dir) && fs.readdirSync(dir).some(f => /\.exe$/i.test(f)) ? dir : null;
}

function trySelfUpdate(repoDir = ROOT, installDir = null, logger = createLogger(), spawnSyncFn = child_process.spawnSync, fsMod = fs) {
    const scriptPath = path.join(repoDir, 'scripts', 'self_update.js');
    if (!fsMod.existsSync(scriptPath)) return { updated: false, reason: 'missing-self-update-script' };
    try {
        const args = [scriptPath, '--apply', '--json', '--timeout', '4500', '--repo-root', repoDir];
        if (installDir) {
            const savedPref = loadLocalizationPref(installDir);
            if (savedPref && savedPref.updateChannel && savedPref.updateChannel !== 'auto') {
                args.push('--channel', savedPref.updateChannel);
                if (savedPref.updateChannel === 'mirror' && savedPref.updateMirrorUrl) args.push('--mirror-url', savedPref.updateMirrorUrl);
                else if (savedPref.updateChannel === 'proxy' && savedPref.updateProxyUrl) args.push('--proxy-url', savedPref.updateProxyUrl);
            }
        }
        const res = spawnSyncFn(process.execPath, args, { cwd: repoDir, encoding: 'utf8', timeout: 5000, windowsHide: true });
        if (!res || res.error) {
            const msg = (res && res.error && res.error.message) || '子處理程序執行失敗';
            logger.log(`[自更新] 自動更新失敗，改用本機現有套件繼續套用: ${msg}`);
            return { updated: false, reason: 'spawn-error', error: msg };
        }
        let parsed = null;
        try {
            const out = String(res.stdout || '').trim();
            if (out) parsed = JSON.parse(out);
        } catch { parsed = null; }
        if (res.status === 0 && parsed && parsed.ok) {
            if (parsed.updated) logger.log(`[自更新] 已自動更新繁體中文套件至 v${parsed.version}`);
            return { updated: Boolean(parsed.updated), version: parsed.version || null, reason: 'ok' };
        }
        const detail = (parsed && parsed.error) || String(res.stderr || res.stdout || '').trim() || `結束碼 ${res.status}`;
        logger.log(`[自更新] 自動更新失敗，改用本機現有套件繼續套用: ${detail.slice(0, 300)}`);
        return { updated: false, reason: (parsed && parsed.reason) || 'update-failed', error: detail };
    } catch (e) {
        logger.log(`[自更新] 自動更新發生例外，改用本機現有套件繼續套用: ${e.message}`);
        return { updated: false, reason: 'exception', error: e.message };
    }
}

function launch(installDir, logger = createLogger(), spawnFn = child_process.spawn, launchArgs = []) {
    const exe = path.join(installDir, 'Antigravity.exe');
    if (!fs.existsSync(exe)) {
        logger.error(`[錯誤] 找不到 ${exe}`);
        return false;
    }
    const safeArgs = Array.isArray(launchArgs) ? launchArgs.filter(isSafeLaunchArg) : [];
    const child = spawnFn(exe, safeArgs, { detached: true, stdio: 'ignore', cwd: installDir });
    if (child && typeof child.unref === 'function') child.unref();
    logger.log(safeArgs.length > 0 ? `[啟動] 已啟動 Antigravity（保留參數: ${safeArgs.join(' ')}）。` : '[啟動] 已啟動 Antigravity。');
    return true;
}

function getAfterUpdateLogPath() {
    return path.join(path.dirname(getPrefsFilePath()), 'after-update.log');
}

function createAfterUpdateLogger(logPath = getAfterUpdateLogPath()) {
    const append = (level, msg) => {
        const line = `[${new Date().toISOString()}] [${level}] ${msg}`;
        try {
            fs.mkdirSync(path.dirname(logPath), { recursive: true });
            if (fs.existsSync(logPath) && fs.statSync(logPath).size > 256 * 1024) fs.writeFileSync(logPath, '', 'utf8');
            fs.appendFileSync(logPath, `${line}${os.EOL}`, 'utf8');
        } catch (_e) {}
    };
    return { log: (msg) => append('INFO', msg), error: (msg) => append('ERROR', msg) };
}

function isPidAlive(pid) {
    if (!pid || pid <= 0) return false;
    try { process.kill(pid, 0); return true; }
    catch (e) { return e.code === 'EPERM'; }
}

function getAsarStatKey(asarPath, fsMod = fs) {
    try {
        const st = fsMod.statSync(asarPath);
        return st.isFile() ? `${st.size}:${st.mtimeMs}` : null;
    } catch (_e) {
        return null;
    }
}

function hasUpdaterProcessRunning(installerPath, execFileSyncFn = child_process.execFileSync) {
    const targets = new Set(['installer.exe', 'uninstall antigravity.exe', 'elevate.exe']);
    if (installerPath) {
        const base = path.win32.basename(String(installerPath)).toLowerCase();
        if (base) targets.add(base);
    }
    try {
        const out = execFileSyncFn('tasklist', ['/fo', 'csv', '/nh'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 5000, windowsHide: true });
        for (const rawLine of String(out || '').split(/\r?\n/)) {
            const m = rawLine.match(/^"([^"]+)"/);
            if (m && targets.has(m[1].trim().toLowerCase())) return true;
        }
        return false;
    } catch (_e) {
        return false;
    }
}

async function runAfterUpdate(parsed, deps = {}) {
    const fsMod = deps.fs || fs;
    const execFileSyncFn = deps.execFileSync || child_process.execFileSync;
    const spawnSyncFn = deps.spawnSync || child_process.spawnSync;
    const spawnFn = deps.spawn || child_process.spawn;
    const sleepFn = deps.sleep || ((ms) => new Promise(resolve => setTimeout(resolve, ms)));
    const nowFn = deps.now || (() => Date.now());
    const isPidAliveFn = deps.isPidAlive || isPidAlive;
    const isRunningFn = deps.isRunning || isRunning;
    const isLocalizedFn = deps.isLocalized || isLocalized;
    const hasUpdaterFn = deps.hasUpdaterProcessRunning || hasUpdaterProcessRunning;
    const resolvePrefsFn = deps.resolveEffectivePrefs || resolveEffectivePrefs;
    const savePrefFn = deps.saveLocalizationPref || saveLocalizationPref;
    const trySelfUpdateFn = deps.trySelfUpdate || trySelfUpdate;
    const launchFn = deps.launch || launch;
    const logger = deps.logger || createAfterUpdateLogger(deps.logPath);

    const installDir = parsed.installDir ? normalizeInstallDir(parsed.installDir) : detectInstallDir(null, execFileSyncFn);
    if (!installDir) {
        logger.error('找不到 Antigravity 安裝目錄，略過更新後自動恢復。');
        return 1;
    }

    const asarPath = path.join(installDir, 'resources', 'app.asar');
    const preAsarKey = parsed.preAsar || getAsarStatKey(asarPath, fsMod);
    const timeoutMs = parsed.timeoutMs || 300000;
    const pollMs = parsed.pollMs || 500;
    const stableMs = deps.stableMs !== undefined ? deps.stableMs : 1500;
    const noChangeAbortMs = deps.noChangeAbortMs !== undefined ? deps.noChangeAbortMs : 30000;
    const retryDelayMs = deps.retryDelayMs !== undefined ? deps.retryDelayMs : 2000;
    const maxAttempts = deps.maxAttempts !== undefined ? deps.maxAttempts : 3;
    const deadline = nowFn() + timeoutMs;

    logger.log(`啟動更新後自動恢復: installDir=${installDir}, parentPid=${parsed.parentPid || 'none'}, relaunch=${Boolean(parsed.relaunch)}`);

    if (parsed.parentPid) {
        while (nowFn() < deadline && isPidAliveFn(parsed.parentPid)) await sleepFn(pollMs);
        if (isPidAliveFn(parsed.parentPid)) {
            logger.error('等待舊版 Antigravity 結束逾時，自動恢復已中止。');
            return 1;
        }
    }

    const afterQuitAt = nowFn();
    let sawAsarChanged = false;
    let sawUpdaterRunning = false;
    let lastStatKey = null;
    let stableSince = null;
    let timedOut = !parsed.forceReinject;

    if (parsed.forceReinject) {
        while (nowFn() < deadline) {
            try { if (!isRunningFn(installDir, execFileSyncFn)) break; } catch (_e) { break; }
            await sleepFn(pollMs);
        }
    } else while (nowFn() < deadline) {
        const currentKey = getAsarStatKey(asarPath, fsMod);
        const updaterBusy = hasUpdaterFn(parsed.installerPath, execFileSyncFn);
        if (updaterBusy) sawUpdaterRunning = true;

        if (!currentKey) {
            sawAsarChanged = true;
            lastStatKey = null;
            stableSince = null;
        } else {
            if (!preAsarKey || currentKey !== preAsarKey) sawAsarChanged = true;
            if (!updaterBusy && sawAsarChanged) {
                if (currentKey !== lastStatKey || stableSince === null) {
                    lastStatKey = currentKey;
                    stableSince = nowFn();
                }
                if ((nowFn() - stableSince) >= stableMs) { timedOut = false; break; }
            } else {
                lastStatKey = currentKey;
                stableSince = null;
            }
        }

        if (!sawAsarChanged && !sawUpdaterRunning && (nowFn() - afterQuitAt) >= noChangeAbortMs) {
            timedOut = false;
            break;
        }
        await sleepFn(pollMs);
    }

    if (timedOut) {
        logger.error('等待官方更新完成逾時，自動恢復已中止。');
        return 1;
    }

    let appRunning = false;
    try { appRunning = isRunningFn(installDir, execFileSyncFn); } catch (e) {
        logger.error(`偵測 Antigravity 執行狀態失敗: ${e.message}`);
        return 1;
    }
    if (appRunning) {
        logger.log('偵測到 Antigravity 已在執行，略過本次套用。');
        return 0;
    }

    let exitCode = 0;
    if (fsMod.existsSync(asarPath)) {
        const localized = isLocalizedFn(asarPath);
        if (!localized || parsed.forceReinject) {
            const prefs = resolvePrefsFn({ parsed, installDir });
            if (prefs.updatePolicy === 'auto') {
                trySelfUpdateFn(ROOT, installDir, logger, spawnSyncFn, fsMod);
            }
            const engineArgs = ['--brand-title', prefs.brandTitle, '--no-kill', '--install-dir', installDir];
            let healed = false;
            for (let attempt = 1; attempt <= maxAttempts; attempt++) {
                logger.log(`正在重新套用繁體中文化 (第 ${attempt}/${maxAttempts} 次)`);
                const res = spawnSyncFn(process.execPath, [path.join(ROOT, 'localization_engine.js'), ...engineArgs], { cwd: ROOT, encoding: 'utf8', timeout: 120000, windowsHide: true });
                if (res && res.status === 0 && isLocalizedFn(asarPath)) {
                    savePrefFn(installDir, prefs);
                    logger.log('更新後繁體中文化自動恢復成功。');
                    healed = true;
                    break;
                }
                const detail = String((res && (res.stderr || res.stdout)) || (res && res.error && res.error.message) || '').trim();
                logger.error(`第 ${attempt} 次套用失敗: ${detail.slice(0, 500)}`);
                if (attempt < maxAttempts) await sleepFn(retryDelayMs);
            }
            if (!healed) exitCode = 1;
        }
    } else {
        logger.error('找不到 app.asar，略過套用。');
        exitCode = 1;
    }

    if (parsed.relaunch) {
        let runningNow = false;
        try { runningNow = isRunningFn(installDir, execFileSyncFn); } catch (_e) { runningNow = true; }
        if (!runningNow) launchFn(installDir, logger, spawnFn, parsed.launchArgs);
    }

    return exitCode;
}

function buildExpectedInjectedBlock(prefs) {
    const { generateJs } = require('../localization_engine');
    return generateJs({ brandTitle: String((prefs && prefs.brandTitle) || 'english') });
}

function isLocalizationCurrent(asarPath, prefs) {
    try {
        const layout = readAsarLayout(asarPath);
        const preload = layout.files.get('dist/preload.js');
        if (!preload || !preload.body) return false;
        const text = preload.body.toString('utf8');
        const startIdx = text.indexOf(SIGNATURE_START);
        if (startIdx === -1) return false;
        const endIdx = text.indexOf(SIGNATURE_END, startIdx);
        if (endIdx === -1) return false;
        return text.slice(startIdx, endIdx + SIGNATURE_END.length) === buildExpectedInjectedBlock(prefs);
    } catch (_e) {
        return false;
    }
}

function main(argv = process.argv.slice(2), deps = {}) {
    const platform = deps.platform || process.platform;
    const execFileSyncFn = deps.execFileSync || child_process.execFileSync;
    const spawnSyncFn = deps.spawnSync || child_process.spawnSync;
    const spawnFn = deps.spawn || child_process.spawn;
    const logger = createLogger();

    let parsed;
    try { parsed = parseArgs(argv); } catch (e) {
        logger.error(`[錯誤] ${e.message}`);
        return 1;
    }

    if (platform !== 'win32') {
        logger.log('[提示] 自動恢復工具目前僅支援 Windows；macOS 請在更新後重新執行 install_mac.command。');
        return 1;
    }

    if (parsed.afterUpdate) return runAfterUpdate(parsed, deps);

    let installDir;
    try { installDir = detectInstallDir(parsed.installDir, execFileSyncFn); } catch (e) {
        logger.error(`[錯誤] ${e.message}`);
        return 1;
    }
    if (!installDir) {
        logger.error('[錯誤] 找不到 Antigravity 安裝目錄，請使用 --install-dir 指定。');
        return 1;
    }

    const asarPath = path.join(installDir, 'resources', 'app.asar');
    let localized = isLocalized(asarPath);
    const prefs = resolveEffectivePrefs({ parsed, installDir });
    if (localized || parsed.brandTitle !== null) saveLocalizationPref(installDir, prefs);

    let running;
    try { running = isRunning(installDir, execFileSyncFn); } catch (e) {
        logger.error(`[錯誤] ${e.message}`);
        return 1;
    }

    const trySelfUpdateFn = deps.trySelfUpdate || trySelfUpdate;
    if (parsed.fix && prefs.updatePolicy === 'auto' && !running) {
        trySelfUpdateFn(ROOT, installDir, logger, spawnSyncFn, fs);
    }

    let upToDate = localized && isLocalizationCurrent(asarPath, prefs);
    const pending = pendingUpdate();
    const statusText = !localized ? '未套用（可能已被官方自動更新覆蓋）' : (upToDate ? '已套用繁體中文化' : '已套用（偵測到本機詞典或引擎有更新）');
    logger.log(`[偵測] 安裝目錄: ${installDir}`);
    logger.log(`[偵測] 狀態: ${statusText}`);
    logger.log(`[偵測] 執行狀態: ${running ? '執行中' : '未執行'}`);
    if (pending) {
        logger.log(`[提示] 偵測到已下載的官方更新封裝: ${pending}`);
    }

    let fixFailed = false;
    if ((!localized || !upToDate) && parsed.fix) {
        if (running) {
            logger.log('[略過] Antigravity 正在執行中，為避免中斷您的工作，請完全結束後再執行。');
        } else {
            const engineArgs = ['--brand-title', prefs.brandTitle, '--no-kill', '--install-dir', installDir];
            for (const extra of parsed.passthrough) {
                if (extra !== '--no-kill') engineArgs.push(extra);
            }
            logger.log(`[修復] 正在重新套用繁體中文化: node localization_engine.js ${engineArgs.join(' ')}`);
            const res = spawnSyncFn(process.execPath, [path.join(ROOT, 'localization_engine.js'), ...engineArgs], { stdio: 'inherit', cwd: ROOT });
            localized = res.status === 0 && isLocalized(asarPath);
            upToDate = localized && isLocalizationCurrent(asarPath, prefs);
            if (localized) {
                saveLocalizationPref(installDir, prefs);
                logger.log('[√] 繁體中文化已恢復。');
            } else {
                fixFailed = true;
                logger.error(`[×] 重新套用失敗（結束碼 ${res.status ?? 1}），已中止啟動。`);
                return 1;
            }
        }
    }

    if (parsed.launch) {
        if (running) logger.log('[提示] Antigravity 已在執行中，未重複啟動。');
        else if (!localized || fixFailed) {
            logger.error('[×] 目前未套用繁體中文化，已中止啟動（請加上 --fix 自動修復）。');
            return 2;
        } else if (!launch(installDir, logger, spawnFn, parsed.launchArgs)) {
            return 1;
        }
    }

    return (localized && (upToDate || (!parsed.fix && parsed.launch))) ? 0 : 2;
}

if (require.main === module) {
    try {
        const ret = main();
        if (ret && typeof ret.then === 'function') {
            ret.then(
                code => { process.exitCode = typeof code === 'number' ? code : 0; },
                e => { console.error('[錯誤]', e.message); process.exitCode = 1; }
            );
        } else {
            process.exitCode = ret;
        }
    } catch (e) {
        console.error('[錯誤]', e.message);
        process.exitCode = 1;
    }
}

module.exports = {
    isSafeLaunchArg,
    extractSafeLaunchArgsFromArgv,
    parseArgs,
    normalizeInstallDir,
    cleanRegistryIconPath,
    detectInstallDir,
    isRunning,
    isLocalized,
    isPidAlive,
    hasUpdaterProcessRunning,
    getAfterUpdateLogPath,
    runAfterUpdate,
    trySelfUpdate,
    buildExpectedInjectedBlock,
    isLocalizationCurrent,
    getPrefsFilePath,
    loadLocalizationPref,
    saveLocalizationPref,
    resolveEffectivePrefs,
    launch,
    main
};
