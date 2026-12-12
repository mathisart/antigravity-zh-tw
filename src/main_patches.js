'use strict';

function escapeRegExp(string) {
    return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function cleanJsContent(content, signatureStart, signatureEnd) {
    const regex = new RegExp('(?:\\r?\\n;)?\\r?\\n?' + escapeRegExp(signatureStart) + '[\\s\\S]*?' + escapeRegExp(signatureEnd), 'g');
    return content.replace(regex, '');
}

function cleanMenuJsContent(content) {
    content = content.replace(/\n?\s*\/\* --- MENU TRANSLATION START --- \*\/[\s\S]*?\/\* --- MENU TRANSLATION END --- \*\//g, '');
    content = content.replace(/\/\* --- MENU TEMPLATE CAPTURE START --- \*\/[\s\S]*?\/\* --- MENU TEMPLATE CAPTURE END --- \*\//g, 'electron_1.Menu.buildFromTemplate(');
    return content;
}

function cleanTrayJsContent(content) {
    content = content.replace(/\n\s*\/\* --- TRAY TRANSLATION START --- \*\/[\s\S]*?\/\* --- TRAY TRANSLATION END --- \*\//g, '');
    content = content.replace(/\n\s*\/\* --- TRAY DOUBLE CLICK START --- \*\/[\s\S]*?\/\* --- TRAY DOUBLE CLICK END --- \*\//g, '');
    content = content.replace(/\n\s*\/\* --- TRAY INSERT TRANSLATION START --- \*\/[\s\S]*?\/\* --- TRAY INSERT TRANSLATION END --- \*\//g, '');
    content = content.replace(/\/\* --- TRAY COUNT START:([A-Za-z0-9+/=]+) --- \*\/[\s\S]*?\/\* --- TRAY COUNT END --- \*\//g, (_m, b64) => Buffer.from(b64, 'base64').toString('utf8'));
    return content;
}

function cleanUtilsJsContent(content) {
    return content.replace(/\n?\s*\/\* --- SIDECAR TRANSLATION START --- \*\/[\s\S]*?\/\* --- SIDECAR TRANSLATION END --- \*\//g, '');
}

function cleanMainEntryJsContent(content) {
    return content.replace(/\n?\s*\/\* --- AG-TW MAIN STATE START --- \*\/[\s\S]*?\/\* --- AG-TW MAIN STATE END --- \*\//g, '');
}

function buildMainStateCenterCode({
    defaultBrandTitle = 'english',
    packVersion = '0.0.0',
    repoRoot = '',
    nodePath = ''
} = {}) {
    return `/* --- AG-TW MAIN STATE START --- */
(() => {
    if (globalThis.__agTwMain && globalThis.__agTwMain.__initialized) return;
    const fs = require('fs');
    const path = require('path');
    const os = require('os');
    const childProcess = require('child_process');

    const BAKED_LOCALE = 'zh-TW';
    const BAKED_BRAND_TITLE = ${JSON.stringify(String(defaultBrandTitle || 'english'))};
    const PACK_VERSION = ${JSON.stringify(String(packVersion || '0.0.0'))};
    const BAKED_REPO_ROOT = ${JSON.stringify(String(repoRoot || ''))};
    const BAKED_NODE_PATH = ${JSON.stringify(String(nodePath || ''))};

    const getElectron = () => {
        if (globalThis.__agTwElectronOverride) return globalThis.__agTwElectronOverride;
        try { return require('electron'); } catch (_e) { return null; }
    };

    const resolveInstallDir = () => {
        if (globalThis.__agTwInstallDirOverride) return String(globalThis.__agTwInstallDirOverride);
        const execP = process.execPath || '';
        if (process.platform === 'darwin') {
            const idx = execP.indexOf('.app/Contents/');
            if (idx !== -1) return execP.slice(0, idx + 4);
        }
        return execP ? path.dirname(execP) : process.cwd();
    };

    const getPrefsFilePath = () => {
        if (globalThis.__agTwPrefsPathOverride) return String(globalThis.__agTwPrefsPathOverride);
        const baseDir = process.platform === 'win32'
            ? (process.env.APPDATA || process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Roaming'))
            : (process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'));
        return path.join(baseDir, 'Antigravity', 'localization-prefs.json');
    };

    const normLocale = (raw) => (raw === 'en' ? 'en' : 'zh-TW');
    const normBrand = (raw) => (raw === 'english' || raw === 'hidden' || raw === 'translated') ? raw : BAKED_BRAND_TITLE;
    const normPolicy = (raw) => (raw === 'manual' || raw === 'notify' || raw === 'auto') ? raw : 'manual';
    const normChannel = (raw) => (raw === 'auto' || raw === 'mirror' || raw === 'proxy' || raw === 'direct') ? raw : 'auto';
    const NodeURL = typeof URL === 'function' ? URL : require('url').URL;
    const normMirrorInput = (raw) => {
        if (typeof raw !== 'string') return '';
        const t = raw.trim();
        if (!t) return '';
        const cand = t.includes('://') ? t : ('https://' + t);
        try {
            const u = new NodeURL(cand.replace('{url}', 'https://example.com/'));
            if ((u.protocol !== 'http:' && u.protocol !== 'https:') || !u.hostname) return null;
            return cand;
        } catch (_e) {
            return null;
        }
    };
    const normProxyInput = (raw) => {
        if (typeof raw !== 'string') return '';
        const t = raw.trim();
        if (!t) return '';
        const cand = t.includes('://') ? t : ('http://' + t);
        try {
            const u = new NodeURL(cand);
            const proto = u.protocol.replace(/:$/, '').toLowerCase();
            if (proto !== 'socks5' && proto !== 'socks5h' && proto !== 'http' && proto !== 'https') return null;
            if (!u.hostname) return null;
            if (u.port) {
                const portNum = Number(u.port);
                if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) return null;
            }
            return cand;
        } catch (_e) {
            return null;
        }
    };

    const parseVer = (v) => {
        const s = String(v || '').trim().replace(/^v/i, '');
        if (!s) return [0, 0, 0, 0];
        const m = s.match(/^([^_-]+)(?:[_-](.+))?$/);
        const base = m ? m[1] : s;
        const suffix = m && m[2] ? m[2] : '';
        const p = base.split('.').map(x => { const n = parseInt(x, 10); return Number.isFinite(n) && n >= 0 ? n : 0; });
        while (p.length < 3) p.push(0);
        let rev = 0;
        if (p.length >= 4) {
            rev = p[3];
        } else if (suffix) {
            const rm = suffix.match(/([0-9]+)/);
            if (rm) { const n = parseInt(rm[1], 10); if (Number.isFinite(n) && n >= 0) rev = n; }
        }
        return [p[0], p[1], p[2], rev];
    };
    const cmpVer = (a, b) => {
        const pa = parseVer(a), pb = parseVer(b);
        for (let i = 0; i < 4; i++) { if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1; }
        return 0;
    };

    const installDir = resolveInstallDir();
    const installKey = path.resolve(installDir).toLowerCase();

    const readAllPrefs = () => {
        try {
            const p = getPrefsFilePath();
            if (!fs.existsSync(p)) return {};
            const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
            return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
        } catch (_e) {
            return {};
        }
    };

    const writeEntry = (entry) => {
        try {
            const p = getPrefsFilePath();
            const all = readAllPrefs();
            all[installKey] = entry;
            fs.mkdirSync(path.dirname(p), { recursive: true });
            fs.writeFileSync(p, JSON.stringify(all, null, 2), 'utf8');
            return true;
        } catch (_e) {
            return false;
        }
    };

    const rawAll = readAllPrefs();
    const saved = rawAll[installKey] && typeof rawAll[installKey] === 'object' ? rawAll[installKey] : null;
    const savedProb = saved && saved.probation && typeof saved.probation === 'object' ? saved.probation : null;

    const state = {
        locale: saved ? normLocale(saved.locale) : BAKED_LOCALE,
        brandTitle: saved ? normBrand(saved.brandTitle) : BAKED_BRAND_TITLE,
        updatePolicy: saved ? normPolicy(saved.updatePolicy) : 'manual',
        updateChannel: saved ? normChannel(saved.updateChannel) : 'auto',
        updateMirrorUrl: saved && typeof saved.updateMirrorUrl === 'string' ? saved.updateMirrorUrl : '',
        updateProxyUrl: saved && typeof saved.updateProxyUrl === 'string' ? saved.updateProxyUrl : '',
        packVersion: PACK_VERSION,
        stagedVersion: saved && typeof saved.stagedVersion === 'string' ? saved.stagedVersion : null,
        safeMode: Boolean(saved && saved.safeMode === true),
        probation: {
            pending: Boolean(savedProb && savedProb.pending === true),
            failures: Number.isInteger(savedProb && savedProb.failures) && savedProb.failures >= 0 ? savedProb.failures : 0
        },
        repoRoot: (saved && typeof saved.repoRoot === 'string' && saved.repoRoot) || BAKED_REPO_ROOT,
        nodePath: (saved && typeof saved.nodePath === 'string' && saved.nodePath) || BAKED_NODE_PATH,
        lastCheckedAt: saved && typeof saved.lastCheckedAt === 'string' ? saved.lastCheckedAt : null,
        lastKnownRemoteVersion: saved && typeof saved.lastKnownRemoteVersion === 'string' ? saved.lastKnownRemoteVersion : null,
        updatedAt: new Date().toISOString()
    };

    const persistState = () => {
        state.updatedAt = new Date().toISOString();
        return writeEntry({
            locale: state.locale,
            brandTitle: state.brandTitle,
            updatePolicy: state.updatePolicy,
            updateChannel: state.updateChannel,
            updateMirrorUrl: state.updateMirrorUrl,
            updateProxyUrl: state.updateProxyUrl,
            packVersion: state.packVersion,
            stagedVersion: state.stagedVersion,
            safeMode: state.safeMode,
            probation: { pending: Boolean(state.probation.pending), failures: state.probation.failures },
            repoRoot: state.repoRoot,
            nodePath: state.nodePath,
            lastCheckedAt: state.lastCheckedAt,
            lastKnownRemoteVersion: state.lastKnownRemoteVersion,
            updatedAt: state.updatedAt
        });
    };

    // 白畫面安全模式熔斷機制：僅寫入 safeMode: true，不更動磁碟上的 app.asar / app.asar.bak
    if (!state.safeMode) {
        if (state.probation.pending) {
            state.probation.failures += 1;
            if (state.probation.failures >= 2) {
                state.safeMode = true;
                state.probation.pending = false;
            } else {
                state.probation.pending = true;
            }
        } else {
            state.probation.pending = true;
        }
        persistState();
    }

    const readRepoVersion = () => {
        try {
            if (!state.repoRoot) return PACK_VERSION;
            const pkgPath = path.join(state.repoRoot, 'package.json');
            if (!fs.existsSync(pkgPath)) return PACK_VERSION;
            const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
            return typeof pkg.version === 'string' && pkg.version.trim() ? pkg.version.trim() : PACK_VERSION;
        } catch (_e) {
            return PACK_VERSION;
        }
    };

    const checkDirWritable = (dirPath) => {
        try {
            if (!dirPath || !fs.existsSync(dirPath)) return false;
            fs.accessSync(dirPath, fs.constants.W_OK);
            return true;
        } catch (_e) {
            return false;
        }
    };

    const resolveCanAutoRestartApply = () => {
        if (process.platform !== 'win32') return false;
        if (!state.repoRoot || !fs.existsSync(path.join(state.repoRoot, 'scripts', 'ensure_localized.js'))) return false;
        const resourcesDir = fs.existsSync(path.join(installDir, 'resources')) ? path.join(installDir, 'resources') : installDir;
        return checkDirWritable(resourcesDir);
    };

    const buildTerminalHint = () => {
        if (process.platform === 'darwin') {
            return state.repoRoot ? ('cd "' + state.repoRoot + '" && ./install_mac.command') : './install_mac.command';
        }
        if (process.platform === 'linux') {
            return state.repoRoot ? ('cd "' + state.repoRoot + '" && ./install_linux.sh') : './install_linux.sh';
        }
        return state.repoRoot ? path.join(state.repoRoot, 'install_win.bat') : 'install_win.bat';
    };

    let cachedTransportSummary = null;
    let cachedTransportAt = 0;
    const TRANSPORT_CACHE_TTL_MS = 5000;
    const resolveTransportSummary = (forceRefresh = false) => {
        if (cachedTransportSummary && !forceRefresh && (Date.now() - cachedTransportAt) < TRANSPORT_CACHE_TTL_MS) {
            return cachedTransportSummary;
        }
        try {
            if (state.repoRoot) {
                const modPath = path.join(state.repoRoot, 'src', 'net_transport.js');
                if (fs.existsSync(modPath)) {
                    if (forceRefresh) {
                        try { delete require.cache[require.resolve(modPath)]; } catch (_e) {}
                    }
                    const netMod = require(modPath);
                    if (netMod && typeof netMod.resolveTransportChain === 'function') {
                        const chain = netMod.resolveTransportChain({
                            updateChannel: state.updateChannel,
                            updateMirrorUrl: state.updateMirrorUrl,
                            updateProxyUrl: state.updateProxyUrl
                        });
                        if (Array.isArray(chain) && chain.length > 0 && chain[0].label) {
                            cachedTransportSummary = chain[0].label;
                            cachedTransportAt = Date.now();
                            return cachedTransportSummary;
                        }
                        if (state.updateChannel === 'mirror') {
                            cachedTransportSummary = 'mirror (未設定有效網址)';
                            cachedTransportAt = Date.now();
                            return cachedTransportSummary;
                        }
                        if (state.updateChannel === 'proxy') {
                            cachedTransportSummary = 'proxy (未設定有效網址)';
                            cachedTransportAt = Date.now();
                            return cachedTransportSummary;
                        }
                    }
                }
            }
        } catch (_e) {}
        if (state.updateChannel === 'mirror') {
            cachedTransportSummary = state.updateMirrorUrl ? ('mirror (' + state.updateMirrorUrl + ')') : 'mirror (未設定有效網址)';
            cachedTransportAt = Date.now();
            return cachedTransportSummary;
        }
        if (state.updateChannel === 'proxy') {
            cachedTransportSummary = state.updateProxyUrl ? ('custom_proxy (' + state.updateProxyUrl + ')') : 'proxy (未設定有效網址)';
            cachedTransportAt = Date.now();
            return cachedTransportSummary;
        }
        cachedTransportSummary = state.updateChannel === 'direct' ? 'direct (forced)' : 'direct';
        cachedTransportAt = Date.now();
        return cachedTransportSummary;
    };

    const resolveHasRollback = () => {
        try {
            return Boolean(state.repoRoot && fs.existsSync(path.join(state.repoRoot, '.backup_prev', '.meta.json')));
        } catch (_e) {
            return false;
        }
    };

    const getLivePrefs = () => ({
        locale: state.locale,
        brandTitle: state.brandTitle,
        updatePolicy: state.updatePolicy,
        safeMode: state.safeMode
    });

    const getState = () => {
        const repoVersion = readRepoVersion();
        const effectiveStaged = (repoVersion && cmpVer(repoVersion, PACK_VERSION) > 0)
            ? repoVersion
            : state.stagedVersion;
        return {
            runningVersion: PACK_VERSION,
            repoVersion,
            stagedVersion: effectiveStaged,
            locale: state.locale,
            brandTitle: state.brandTitle,
            updatePolicy: state.updatePolicy,
            updateChannel: state.updateChannel,
            updateMirrorUrl: state.updateMirrorUrl,
            updateProxyUrl: state.updateProxyUrl,
            safeMode: state.safeMode,
            repoRoot: state.repoRoot,
            installDir,
            platform: process.platform,
            canAutoRestartApply: resolveCanAutoRestartApply(),
            transportSummary: resolveTransportSummary(),
            hasRollback: resolveHasRollback(),
            lastKnownRemoteVersion: state.lastKnownRemoteVersion,
            lastCheckedAt: state.lastCheckedAt
        };
    };

    const sidecarFrames = globalThis.__agTwSidecarFrames instanceof Set
        ? globalThis.__agTwSidecarFrames
        : (globalThis.__agTwSidecarFrames = new Set());

    const broadcastPrefs = () => {
        const live = getLivePrefs();
        try { if (typeof globalThis.__agTwRefreshMenu === 'function') globalThis.__agTwRefreshMenu(); } catch (_e) {}
        try { if (typeof globalThis.__agTwRefreshTray === 'function') globalThis.__agTwRefreshTray(); } catch (_e) {}
        const el = getElectron();
        if (el && el.BrowserWindow && typeof el.BrowserWindow.getAllWindows === 'function') {
            for (const win of el.BrowserWindow.getAllWindows()) {
                try {
                    if (!win || (typeof win.isDestroyed === 'function' && win.isDestroyed())) continue;
                    const wc = win.webContents;
                    if (wc && (!wc.isDestroyed || !wc.isDestroyed()) && typeof wc.send === 'function') {
                        wc.send('ag-tw:prefs-changed', live);
                    }
                } catch (_e) {}
            }
        }
        const jsCall = 'window.__agTwApplyPrefs && window.__agTwApplyPrefs(' + JSON.stringify(live) + ');';
        for (const frame of Array.from(sidecarFrames)) {
            try {
                if (!frame || (typeof frame.isDestroyed === 'function' && frame.isDestroyed())) {
                    sidecarFrames.delete(frame);
                    continue;
                }
                if (typeof frame.executeJavaScript === 'function') {
                    Promise.resolve(frame.executeJavaScript(jsCall)).catch(() => {});
                }
            } catch (_e) {
                sidecarFrames.delete(frame);
            }
        }
    };

    const setPrefs = (patch) => {
        if (!patch || typeof patch !== 'object') {
            return { ok: false, error: '無效的偏好設定參數' };
        }
        let visualChanged = false;
        let transportChanged = false;
        if (patch.locale !== undefined) {
            if (patch.locale !== 'zh-TW' && patch.locale !== 'en') {
                return { ok: false, error: '不支援的語言選項: ' + String(patch.locale) };
            }
            if (state.locale !== patch.locale) visualChanged = true;
            state.locale = patch.locale;
        }
        if (patch.brandTitle !== undefined) {
            if (patch.brandTitle !== 'english' && patch.brandTitle !== 'hidden' && patch.brandTitle !== 'translated') {
                return { ok: false, error: '不支援的品牌名稱模式: ' + String(patch.brandTitle) };
            }
            if (state.brandTitle !== patch.brandTitle) visualChanged = true;
            state.brandTitle = patch.brandTitle;
        }
        if (patch.updatePolicy !== undefined) {
            if (patch.updatePolicy !== 'manual' && patch.updatePolicy !== 'notify' && patch.updatePolicy !== 'auto') {
                return { ok: false, error: '不支援的更新原則: ' + String(patch.updatePolicy) };
            }
            state.updatePolicy = patch.updatePolicy;
        }
        if (patch.updateChannel !== undefined) {
            if (patch.updateChannel !== 'auto' && patch.updateChannel !== 'mirror' && patch.updateChannel !== 'proxy' && patch.updateChannel !== 'direct') {
                return { ok: false, error: '不支援的更新通道: ' + String(patch.updateChannel) };
            }
            state.updateChannel = patch.updateChannel;
            transportChanged = true;
        }
        if (patch.updateMirrorUrl !== undefined) {
            const norm = normMirrorInput(patch.updateMirrorUrl);
            if (norm === null) {
                return { ok: false, error: '鏡像網址無效，請輸入有效的 http:// 或 https:// 網址' };
            }
            state.updateMirrorUrl = norm;
            transportChanged = true;
        }
        if (patch.updateProxyUrl !== undefined) {
            const norm = normProxyInput(patch.updateProxyUrl);
            if (norm === null) {
                return { ok: false, error: '代理伺服器網址無效，請輸入 socks5:// 或 http:// 位址（如 socks5://127.0.0.1:1080）' };
            }
            state.updateProxyUrl = norm;
            transportChanged = true;
        }
        if (typeof patch.safeMode === 'boolean') {
            if (state.safeMode !== patch.safeMode) visualChanged = true;
            state.safeMode = patch.safeMode;
            if (!patch.safeMode) {
                state.probation.pending = false;
                state.probation.failures = 0;
            }
        }
        if (transportChanged) {
            cachedTransportSummary = null;
            resolveTransportSummary(true);
        }
        persistState();
        if (visualChanged) broadcastPrefs();
        return { ok: true, state: getState() };
    };

    const pickRepoRoot = async () => {
        const el = getElectron();
        if (!el || !el.dialog || typeof el.dialog.showOpenDialog !== 'function') {
            return { ok: false, error: '系統資料夾選擇器無法使用' };
        }
        const defaultPath = state.repoRoot && fs.existsSync(state.repoRoot) ? state.repoRoot : undefined;
        const result = await el.dialog.showOpenDialog({
            title: state.locale === 'en'
                ? 'Select Antigravity zh-TW Localization Folder'
                : '選擇臺灣繁體中文套件根目錄 (antigravity-zh-tw)',
            defaultPath,
            properties: ['openDirectory']
        });
        if (!result || result.canceled || !Array.isArray(result.filePaths) || !result.filePaths[0]) {
            return { ok: true, canceled: true };
        }
        const chosen = path.resolve(String(result.filePaths[0]));
        if (!fs.existsSync(path.join(chosen, 'localization_engine.js')) || !fs.existsSync(path.join(chosen, 'package.json'))) {
            return {
                ok: false,
                error: state.locale === 'en'
                    ? 'Selected folder is missing localization_engine.js or package.json.'
                    : '所選資料夾缺少 localization_engine.js 或 package.json，請選擇正確的套件根目錄。'
            };
        }
        state.repoRoot = chosen;
        cachedTransportSummary = null;
        resolveTransportSummary(true);
        persistState();
        return { ok: true, canceled: false, repoRoot: chosen, state: getState() };
    };

    const openPath = async (payload) => {
        const target = payload && typeof payload === 'object' ? payload.target : null;
        if (target !== 'repoRoot' && target !== 'installDir') {
            return { ok: false, error: '非法路徑目標：僅允許開啟套件目錄或應用程式目錄' };
        }
        const resolved = target === 'repoRoot' ? state.repoRoot : installDir;
        if (!resolved || !fs.existsSync(resolved)) {
            return { ok: false, error: '目錄不存在: ' + String(resolved || '') };
        }
        const el = getElectron();
        if (!el || !el.shell || typeof el.shell.openPath !== 'function') {
            return { ok: false, error: 'shell.openPath 無法使用' };
        }
        const errMsg = await el.shell.openPath(resolved);
        return errMsg ? { ok: false, error: String(errMsg) } : { ok: true };
    };

    const loadSelfUpdater = () => {
        if (!state.repoRoot) throw new Error('尚未設定套件目錄 (repoRoot)');
        const modPath = path.join(state.repoRoot, 'scripts', 'self_update.js');
        if (!fs.existsSync(modPath)) throw new Error('找不到自更新模組: ' + modPath);
        try { delete require.cache[require.resolve(modPath)]; } catch (_e) {}
        return require(modPath);
    };

    const checkUpdate = async () => {
        try {
            cachedTransportSummary = null;
            const updater = loadSelfUpdater();
            const res = await updater.checkUpdate({
                repoRoot: state.repoRoot,
                updateChannel: state.updateChannel,
                updateMirrorUrl: state.updateMirrorUrl,
                updateProxyUrl: state.updateProxyUrl
            });
            state.lastCheckedAt = new Date().toISOString();
            if (res && res.ok && res.remoteVersion) {
                state.lastKnownRemoteVersion = res.remoteVersion;
            }
            persistState();
            return res;
        } catch (err) {
            return { ok: false, hasUpdate: false, remoteVersion: null, notes: '', transport: null, error: err && err.message ? err.message : String(err) };
        }
    };

    const stageUpdate = async () => {
        try {
            const updater = loadSelfUpdater();
            const res = await updater.stageAndApplyUpdate({
                repoRoot: state.repoRoot,
                nodePath: state.nodePath,
                updateChannel: state.updateChannel,
                updateMirrorUrl: state.updateMirrorUrl,
                updateProxyUrl: state.updateProxyUrl
            });
            const canAuto = resolveCanAutoRestartApply();
            const hint = buildTerminalHint();
            if (res && res.ok) {
                if (res.updated && res.version) {
                    state.stagedVersion = res.version;
                    state.lastKnownRemoteVersion = res.version;
                    persistState();
                }
                return {
                    ok: true,
                    updated: Boolean(res.updated),
                    alreadyLatest: Boolean(res.alreadyLatest),
                    version: res.version,
                    transport: res.transport,
                    needsTerminalApply: !canAuto,
                    terminalHint: canAuto ? undefined : hint
                };
            }
            return {
                ok: false,
                version: null,
                transport: null,
                needsTerminalApply: !canAuto,
                terminalHint: canAuto ? undefined : hint,
                error: (res && res.error) || '更新下載失敗'
            };
        } catch (err) {
            return { ok: false, version: null, transport: null, needsTerminalApply: true, terminalHint: buildTerminalHint(), error: err && err.message ? err.message : String(err) };
        }
    };

    const applyRestart = async () => {
        const canAuto = resolveCanAutoRestartApply();
        const hint = buildTerminalHint();
        if (!canAuto) {
            return {
                ok: false,
                error: '目前系統或安裝目錄不支援在應用程式內自動重啟寫入，請於終端機手動執行安裝工具：' + hint,
                terminalHint: hint
            };
        }
        const ensureScript = path.join(state.repoRoot, 'scripts', 'ensure_localized.js');
        const nodeBin = (state.nodePath && fs.existsSync(state.nodePath)) ? state.nodePath : 'node';
        try {
            const args = [
                ensureScript,
                '--after-update',
                '--relaunch',
                '--force-reinject',
                '--install-dir', installDir,
                '--parent-pid', String(process.pid),
                '--brand-title', state.brandTitle
            ];
            const child = childProcess.spawn(nodeBin, args, {
                detached: true,
                stdio: 'ignore',
                cwd: state.repoRoot,
                windowsHide: true
            });
            if (child && typeof child.unref === 'function') child.unref();
            const el = getElectron();
            if (el && el.app && typeof el.app.quit === 'function') {
                setTimeout(() => { try { el.app.quit(); } catch (_e) {} }, 120);
            }
            return { ok: true };
        } catch (err) {
            return { ok: false, error: '啟動重啟套用程序失敗: ' + (err && err.message ? err.message : String(err)), terminalHint: hint };
        }
    };

    const rollback = async () => {
        try {
            const updater = loadSelfUpdater();
            const res = updater.rollbackUpdate({ repoRoot: state.repoRoot });
            if (res && res.ok) {
                state.stagedVersion = res.restoredVersion && cmpVer(res.restoredVersion, PACK_VERSION) !== 0
                    ? res.restoredVersion
                    : null;
                persistState();
            }
            return res;
        } catch (err) {
            return { ok: false, error: err && err.message ? err.message : String(err) };
        }
    };

    const markHealthy = () => {
        state.probation.pending = false;
        state.probation.failures = 0;
        persistState();
        return { ok: true };
    };

    const registerIpc = (elMod) => {
        const el = elMod || getElectron();
        if (!el || !el.ipcMain || typeof el.ipcMain.handle !== 'function') return false;
        if (el.ipcMain.__agTwHandlersRegistered) return true;
        el.ipcMain.__agTwHandlersRegistered = true;
        el.ipcMain.handle('ag-tw:get-state', () => getState());
        el.ipcMain.handle('ag-tw:set-prefs', (_ev, patch) => setPrefs(patch));
        el.ipcMain.handle('ag-tw:open-path', (_ev, payload) => openPath(payload));
        el.ipcMain.handle('ag-tw:pick-repo-root', () => pickRepoRoot());
        el.ipcMain.handle('ag-tw:check-update', () => checkUpdate());
        el.ipcMain.handle('ag-tw:stage-update', () => stageUpdate());
        el.ipcMain.handle('ag-tw:apply-restart', () => applyRestart());
        el.ipcMain.handle('ag-tw:rollback', () => rollback());
        el.ipcMain.handle('ag-tw:mark-healthy', () => markHealthy());
        return true;
    };

    globalThis.__agTwPick = (en, zhTW) => (state.safeMode || state.locale === 'en') ? en : zhTW;

    globalThis.__agTwMain = {
        __initialized: true,
        getLocale: () => (state.safeMode ? 'en' : state.locale),
        getLivePrefs,
        getState,
        setPrefs,
        openPath,
        pickRepoRoot,
        checkUpdate,
        stageUpdate,
        applyRestart,
        rollback,
        markHealthy,
        broadcastPrefs,
        registerIpc
    };

    registerIpc();
})();
/* --- AG-TW MAIN STATE END --- */`;
}

function patchMainEntryJs(mainContent, options = {}) {
    const cleaned = cleanMainEntryJsContent(mainContent);
    const stateBlock = buildMainStateCenterCode(options);
    const strictMatch = cleaned.match(/^(['"]use strict['"];?\r?\n)/);
    if (strictMatch) {
        return strictMatch[1] + stateBlock + '\n' + cleaned.slice(strictMatch[1].length);
    }
    return stateBlock + '\n' + cleaned;
}

function patchUtilsJs(utilsContent, signatureStart, signatureEnd) {
    console.log('[修改] 正在向 utils.js 注入伴生面板 (Sidecar) 繁體中文化掛鉤...');
    const cleaned = cleanUtilsJsContent(utilsContent);
    const targetStr = "hubContents.on('will-navigate', guardExternalNavigation);";
    const idx = cleaned.indexOf(targetStr);
    if (idx === -1) {
        console.warn('[警告] 未能在 utils.js 中找到 Sidecar 掛鉤插入點。');
        return cleaned;
    }

    const sidecarHookJs = `/* --- SIDECAR TRANSLATION START --- */
    const getSidecarLocalizationScript = () => {
        const preloadFile = typeof path_1 !== 'undefined' && path_1 && path_1.default
            ? path_1.default.join(__dirname, 'preload.js')
            : require('path').join(__dirname, 'preload.js');
        const cacheKey = '__agSidecarLocalizationScript:' + preloadFile;
        if (typeof globalThis[cacheKey] === 'string') {
            return globalThis[cacheKey];
        }
        try {
            const fsMod = typeof fs !== 'undefined' && fs && typeof fs.readFileSync === 'function' ? fs : require('fs');
            const preloadSrc = fsMod.readFileSync(preloadFile, 'utf8');
            const sIdx = preloadSrc.indexOf(${JSON.stringify(signatureStart)});
            const eIdx = sIdx !== -1 ? preloadSrc.indexOf(${JSON.stringify(signatureEnd)}, sIdx + ${signatureStart.length}) : -1;
            if (sIdx !== -1 && eIdx !== -1 && sIdx < eIdx) {
                const extracted = preloadSrc.slice(sIdx, eIdx + ${signatureEnd.length});
                globalThis[cacheKey] = extracted;
                return extracted;
            }
        } catch (_err) {}
        return '';
    };
    const resolveSidecarSubframe = (event, frameProcessId, frameRoutingId) => {
        if (event && event.frame) return event.frame;
        if (typeof frameProcessId === 'number' && typeof frameRoutingId === 'number') {
            return electron_1.webFrameMain?.fromId?.(frameProcessId, frameRoutingId) ?? null;
        }
        return null;
    };
    const checkSidecarIframeInHub = (targetUrl) => {
        try {
            const target = new URL(targetUrl);
            const iframes = document.querySelectorAll('iframe[data-testid="sidecar-iframe"]');
            for (const el of iframes) {
                const raw = el.getAttribute('src') || el.src || '';
                if (!raw) continue;
                const u = new URL(raw, location.href);
                if (u.origin !== target.origin) continue;
                const baseDir = u.pathname.slice(0, u.pathname.lastIndexOf('/') + 1);
                if (u.origin !== location.origin || target.pathname === u.pathname || target.pathname.startsWith(baseDir)) {
                    return true;
                }
            }
        } catch (_e) {}
        return false;
    };
    const injectSidecarSubframe = (frame) => {
        try {
            const winDestroyed = typeof win !== 'undefined' && win && win.isDestroyed?.();
            if (!frame || frame.isDestroyed?.() || winDestroyed || hubContents.isDestroyed?.()) return;
            const mainFrame = hubContents.mainFrame;
            if (!mainFrame || frame === mainFrame || frame.parent !== mainFrame) return;
            const frameUrl = String(frame.url || '');
            if (!/^(?:https?|plugin):\\/\\//i.test(frameUrl)) return;
            const frameOrigin = String(frame.origin || '');
            if (!frameOrigin || frameOrigin === 'null') return;
            const script = getSidecarLocalizationScript();
            if (!script) return;
            const checkExpr = '(' + checkSidecarIframeInHub.toString() + ')(' + JSON.stringify(frameUrl) + ')';
            Promise.resolve(mainFrame.executeJavaScript(checkExpr))
                .then((isSidecar) => {
                    if (!isSidecar) return;
                    const winDestroyedLater = typeof win !== 'undefined' && win && win.isDestroyed?.();
                    if (frame.isDestroyed?.() || winDestroyedLater || hubContents.isDestroyed?.()) return;
                    const reg = globalThis.__agTwSidecarFrames instanceof Set
                        ? globalThis.__agTwSidecarFrames
                        : (globalThis.__agTwSidecarFrames = new Set());
                    reg.add(frame);
                    return Promise.resolve(frame.executeJavaScript(script)).then(() => {
                        if (frame.isDestroyed?.()) return;
                        if (globalThis.__agTwMain && typeof globalThis.__agTwMain.getLivePrefs === 'function') {
                            const live = globalThis.__agTwMain.getLivePrefs();
                            return frame.executeJavaScript('window.__agTwApplyPrefs && window.__agTwApplyPrefs(' + JSON.stringify(live) + ');');
                        }
                    });
                })
                .catch((err) => {
                    console.warn('[中文化] Sidecar 注入失敗:', err && err.message ? err.message : err);
                });
        } catch (_err) {}
    };
    const onSidecarFrameNavigate = (event, _url, _httpResponseCode, _httpStatusText, isMainFrame, frameProcessId, frameRoutingId) => {
        if (isMainFrame) return;
        injectSidecarSubframe(resolveSidecarSubframe(event, frameProcessId, frameRoutingId));
    };
    const onSidecarFrameFinishLoad = (event, isMainFrame, frameProcessId, frameRoutingId) => {
        if (isMainFrame) return;
        injectSidecarSubframe(resolveSidecarSubframe(event, frameProcessId, frameRoutingId));
    };
    hubContents.on('did-frame-navigate', onSidecarFrameNavigate);
    hubContents.on('did-frame-finish-load', onSidecarFrameFinishLoad);
    if (typeof win !== 'undefined' && win && typeof win.on === 'function') {
        win.on('closed', () => {
            hubContents.off?.('did-frame-navigate', onSidecarFrameNavigate);
            hubContents.off?.('did-frame-finish-load', onSidecarFrameFinishLoad);
        });
    }
    /* --- SIDECAR TRANSLATION END --- */`;

    console.log('[修改] 伴生面板 (Sidecar) 繁體中文化掛鉤注入成功！');
    return cleaned.substring(0, idx) + sidecarHookJs + '\n    ' + cleaned.substring(idx);
}

function patchPreloadJs(content, translationJs, signatureStart, signatureEnd) {
    console.log('[修改] 正在向 preload.js 注入繁體中文化引擎...');
    const cleanedContent = cleanJsContent(content, signatureStart, signatureEnd);
    const newContent = cleanedContent + '\n;\n' + translationJs;
    console.log('[修改] preload.js 注入成功！');
    return newContent;
}

function patchMenuJs(menuContent) {
    console.log('[修改] 正在向 menu.js 注入選單繁體中文化...');
    const menuCleaned = cleanMenuJsContent(menuContent);

    const menuTranslationJs = `
    /* --- MENU TRANSLATION START --- */
    const MENU_TRANSLATIONS_TW = {
        'File': '檔案',
        'Edit': '編輯',
        'View': '檢視',
        'Window': '視窗',
        'Help': '說明',
        'New Window': '開新視窗',
        'Create Project': '建立專案',
        'Command Palette': '命令選擇區',
        'Docs': '說明文件',
        'Check for Updates': '檢查更新',
        'Checking for Updates...': '正在檢查更新...',
        'Downloading Update...': '正在下載更新...',
        'Restart to Update': '重新啟動以更新',
        'Toggle Developer Tools': '切換開發人員工具',
        'Undo': '復原',
        'Redo': '重做',
        'Cut': '剪下',
        'Copy': '複製',
        'Paste': '貼上',
        'Select All': '全選',
        'Minimize': '最小化',
        'Maximize': '最大化',
        'Close': '關閉',
        'Zoom': '縮放',
        'Reset Zoom': '重設縮放',
        'Actual Size': '實際大小',
        'Zoom In': '放大',
        'Zoom Out': '縮小',
        'Toggle Full Screen': '切換全螢幕',
        'Toggle Between Light/Dark Themes': '切換淺色／深色佈景主題',
        'Split Terminal': '分割終端機',
        'Split Conversation Horizontally': '水平分割對話',
        'Split Conversation Vertically': '垂直分割對話',
        'Split': '分割',
        'Split Right': '向右分割',
        'Split Down': '向下分割',
        'Replace With New': '取代為新對話',
        'Show in File Explorer': '在檔案總管中顯示',
        'Reveal in Finder': '在 Finder 中顯示',
        'Find in conversation': '在對話中尋找',
        'Connect to WSL': '連線至 WSL',
        'Reopen Locally': '在本機重新開啟',
        'About Antigravity': '關於 Antigravity',
        'Settings...': '設定...',
        'Preferences...': '偏好設定...',
        'Services': '服務',
        'Hide Antigravity': '隱藏 Antigravity',
        'Hide Others': '隱藏其他',
        'Show All': '顯示全部',
        'Quit Antigravity': '結束 Antigravity',
        'Quit': '結束',
        'Paste and Match Style': '貼上並符合樣式',
        'Delete': '刪除',
        'Bring All to Front': '將此程式所有視窗移至最前',
        'Close Window': '關閉視窗',
        'Version': '版本',
        'Reload': '重新載入',
        'Force Reload': '強制重新載入',
        'Substitutions': '替代',
        'Show Substitutions': '顯示替代',
        'Smart Quotes': '智慧型引號',
        'Smart Dashes': '智慧型破折號',
        'Text Replacement': '文字替代',
        'Speech': '語音',
        'Start Speaking': '開始朗讀',
        'Stop Speaking': '停止朗讀',
        'Reload Window': '重新載入視窗',
        'Toggle Fullscreen': '切換全螢幕',
        'Toggle Full-Screen': '切換全螢幕',
        'Enter Full Screen': '進入全螢幕',
        'Exit Full Screen': '退出全螢幕',
        'Appearance': '外觀',
        'Select Theme': '選取佈景主題',
        'Toggle Sidebar': '切換側邊欄',
        'Customize Sidebar': '自訂側邊欄',
        'Toggle Aux Pane': '切換輔助面板',
        'Toggle Terminal': '切換終端機',
        'Toggle Secondary Side Bar': '切換次要側邊欄',
        'Open Command Palette': '開啟命令選擇區',
        'Open Launchpad': '開啟啟動台',
        'Open Project Picker': '開啟專案選擇器',
        'Open Conversation History': '開啟對話記錄',
        'Open Keyboard Shortcuts': '開啟鍵盤快速鍵',
        'Keyboard Shortcuts': '鍵盤快速鍵',
        'Remove From Split': '結束分割',
        'Remove from Split': '從分割檢視中移除',
        'Equalize Split Panes': '均分分割窗格',
        'Next Aux Pane Tab': '下一個輔助面板分頁',
        'Previous Aux Pane Tab': '上一個輔助面板分頁',
        'Collapse All Folders': '摺疊所有資料夾',
        'Expand All Folders': '展開所有資料夾',
        'Word Wrap': '自動換行',
        'Toggle Word Wrap': '切換自動換行',
        'Front': '移至最前',
        'Show Previous Tab': '顯示上一個分頁',
        'Show Next Tab': '顯示下一個分頁',
        'Move Tab to New Window': '將分頁移至新視窗',
        'Merge All Windows': '合併所有視窗',
        'Tile Window to Left of Screen': '將視窗並排至螢幕左側',
        'Tile Window to Right of Screen': '將視窗並排至螢幕右側',
        'Move Window to Left Side of Screen': '將視窗移至螢幕左側',
        'Move Window to Right Side of Screen': '將視窗移至螢幕右側',
        'Fill': '填滿',
        'Center': '置中',
        'Move & Resize': '移動並調整大小',
        'New Conversation': '新增對話',
        'New Remote Window': '新增遠端視窗',
        'New Editor Window': '新增編輯器視窗',
        'New Tab': '新增分頁',
        'New Terminal Tab': '新增終端機分頁',
        'Open...': '開啟...',
        'Open Folder...': '開啟資料夾...',
        'Open Folder': '開啟資料夾',
        'Open Workspace...': '開啟工作區...',
        'Open Workspace': '開啟工作區',
        'Open Recent': '開啟最近項目',
        'Clear Menu': '清除選單',
        'Clear Recently Opened': '清除最近開啟記錄',
        'Save': '儲存',
        'Save As...': '另存新檔...',
        'Save All': '全部儲存',
        'Revert File': '還原檔案',
        'Close Tab': '關閉分頁',
        'Close Editor': '關閉編輯器',
        'Close Folder': '關閉資料夾',
        'Close Project': '關閉專案',
        'Connect to Remote...': '連線至遠端...',
        'Connect to Remote Workspace': '連線至遠端工作區',
        'Connect to SSH...': '連線至 SSH...',
        'Show in File Manager': '在檔案管理員中顯示',
        'Open in Editor': '在編輯器中開啟',
        'Exit': '結束',
        'Find': '尋找',
        'Find...': '尋找...',
        'Find in Conversation': '在對話中尋找',
        'Find Next': '找下一個',
        'Find Previous': '找上一個',
        'Replace': '取代',
        'Replace...': '取代...',
        'Spelling and Grammar': '拼字與文法',
        'Show Spelling and Grammar': '顯示拼字與文法',
        'Check Document Now': '立即檢查文件',
        'Check Spelling While Typing': '輸入時即時檢查拼字',
        'Check Grammar With Spelling': '連同拼字檢查文法',
        'Correct Spelling Automatically': '自動更正拼字',
        'Smart Copy/Paste': '智慧型拷貝／貼上',
        'Smart Links': '智慧型連結',
        'Data Detectors': '資料偵測器',
        'Transformations': '轉換',
        'Make Upper Case': '轉為大寫',
        'Make Lower Case': '轉為小寫',
        'Capitalize': '字首大寫',
        'Start Dictation...': '開始聽寫...',
        'Emoji & Symbols': '表情符號與符號',
        'Copy conversation markdown': '複製對話 Markdown',
        'Copy Conversation Markdown': '複製對話 Markdown',
        'Check for Updates...': '檢查更新...',
        'Download Update': '下載更新',
        'Restart to Update...': '重新啟動以更新...',
        'Settings': '設定',
        'Preferences': '偏好設定',
        'Open Settings': '開啟設定',
        'Hide': '隱藏',
        'Sign In': '登入',
        'Sign Out': '登出',
        'Sign out': '登出',
        'Install Shell Command': '安裝命令列工具',
        'Install IDE': '安裝 IDE',
        'Documentation': '說明文件',
        'Release Notes': '版本資訊',
        'Report Issue': '回報問題',
        'Send Feedback': '傳送意見回饋',
        'Provide Feedback': '提供意見回饋',
        'Download Diagnostics': '下載診斷資訊',
        'Show Logs': '顯示記錄檔',
        'Open Logs Folder': '開啟記錄檔資料夾',
        'About': '關於',
        'Privacy Policy': '隱私權政策',
        'Terms of Service': '服務條款',
        'License': '授權條款',
        'Developer': '開發人員',
        'Developer: Reset NUX': '開發人員：重設新使用者引導',
        'Developer: Reset Onboarding': '開發人員：重設初始引導',
        'Restart Main Language Server': '重新啟動主語言伺服器',
        'Clear Cache': '清除快取',
        'View Usage': '檢視用量'
    };
    const MENU_LOWER_TW = Object.fromEntries(Object.entries(MENU_TRANSLATIONS_TW).map(([k, v]) => [k.toLowerCase(), v]));

    function getMenuActiveLocale() {
        if (globalThis.__agTwMain && typeof globalThis.__agTwMain.getLocale === 'function') {
            return globalThis.__agTwMain.getLocale();
        }
        return 'zh-TW';
    }

    function cloneTemplateList(list) {
        if (!Array.isArray(list)) return [];
        return list.map(item => {
            if (!item || typeof item !== 'object') return item;
            const copy = { ...item };
            if (Array.isArray(item.submenu)) copy.submenu = cloneTemplateList(item.submenu);
            return copy;
        });
    }

    function buildAgTwHelpSubmenuTemplate() {
        const st = globalThis.__agTwMain && typeof globalThis.__agTwMain.getState === 'function'
            ? globalThis.__agTwMain.getState()
            : null;
        const loc = getMenuActiveLocale();
        const safe = Boolean(st && st.safeMode);
        const selectedLoc = st ? st.locale : loc;
        const pick = (en, tw) => loc === 'en' ? en : tw;
        const subItems = [
            {
                label: '繁體中文（臺灣）',
                type: 'radio',
                checked: !safe && selectedLoc === 'zh-TW',
                click: () => { try { globalThis.__agTwMain && globalThis.__agTwMain.setPrefs({ locale: 'zh-TW', safeMode: false }); } catch (_e) {} }
            },
            {
                label: 'English (Original)',
                type: 'radio',
                checked: !safe && selectedLoc === 'en',
                click: () => { try { globalThis.__agTwMain && globalThis.__agTwMain.setPrefs({ locale: 'en', safeMode: false }); } catch (_e) {} }
            },
            { type: 'separator' },
            {
                label: pick('Check Localization Updates...', '檢查繁體中文套件更新...'),
                click: async () => {
                    try {
                        if (!globalThis.__agTwMain) return;
                        const res = await globalThis.__agTwMain.checkUpdate();
                        const dlg = electron_1 && electron_1.dialog;
                        if (dlg && typeof dlg.showMessageBox === 'function') {
                            const title = pick('Antigravity zh-TW Localization Update', '繁體中文套件更新檢查');
                            const msg = !res || !res.ok
                                ? pick('Update check failed: ', '檢查更新失敗：') + String((res && res.error) || 'unknown')
                                : (res.hasUpdate
                                    ? pick('New version available: v', '發現新版本：v') + res.remoteVersion + (res.notes ? ('\\n' + res.notes) : '')
                                    : pick('Already up to date: v', '目前已是最新版本：v') + (res.localVersion || ''));
                            dlg.showMessageBox({ type: 'info', title, message: msg, buttons: [pick('OK', '確定')] });
                        }
                    } catch (_e) {}
                }
            },
            {
                label: pick('Open Localization Folder', '開啟套件目錄'),
                click: () => { try { globalThis.__agTwMain && globalThis.__agTwMain.openPath({ target: 'repoRoot' }); } catch (_e) {} }
            }
        ];
        if (safe) {
            subItems.push({ type: 'separator' });
            subItems.push({
                label: pick('Exit Safe Mode', '退出安全模式'),
                click: () => { try { globalThis.__agTwMain && globalThis.__agTwMain.setPrefs({ safeMode: false }); } catch (_e) {} }
            });
        }
        return {
            _agTwSubmenu: true,
            label: pick('Language & Localization (zh-TW)', '語言與繁體中文化 (zh-TW)'),
            submenu: subItems
        };
    }

    function translateTemplateList(list, locale) {
        const trans = locale === 'en' ? null : MENU_TRANSLATIONS_TW;
        const lowerTrans = locale === 'en' ? null : MENU_LOWER_TW;
        let helpTarget = null;
        for (const item of list) {
            if (!item || typeof item !== 'object' || item._agTwSubmenu) continue;
            const origLabel = item._origLabel !== undefined ? item._origLabel : (item.label || '');
            item._origLabel = origLabel;
            let mnemonic = '';
            let cleanLabel = origLabel;
            const m = origLabel.match(/&([a-zA-Z])/);
            if (m) {
                mnemonic = '(&' + m[1] + ')';
                cleanLabel = origLabel.replace('&', '');
            }
            item._origCleanLabel = cleanLabel;
            const normLabel = cleanLabel.replace(/…/g, '...').trim();
            if (cleanLabel === 'Help' || item.role === 'help') helpTarget = item;
            if (trans) {
                const hit = trans[cleanLabel] || trans[normLabel] || trans[origLabel] || lowerTrans[normLabel.toLowerCase()];
                if (hit) {
                    item.label = hit + mnemonic;
                } else if (/^Version\\s*([\\d\\.]*)$/i.test(cleanLabel)) {
                    item.label = cleanLabel.replace(/^Version\\s*([\\d\\.]*)$/i, (_m, v) => v ? '版本 ' + v : '版本');
                }
            } else if (origLabel) {
                item.label = origLabel;
            }
            if (Array.isArray(item.submenu)) translateTemplateList(item.submenu, locale);
        }
        if (helpTarget && Array.isArray(helpTarget.submenu)) {
            helpTarget.submenu = helpTarget.submenu.filter(it => !(it && it._agTwSubmenu));
            helpTarget.submenu.push({ _agTwSubmenu: true, type: 'separator' });
            helpTarget.submenu.push(buildAgTwHelpSubmenuTemplate());
        }
    }

    function translateMenu(items) {
        const locale = getMenuActiveLocale();
        const trans = locale === 'en' ? null : MENU_TRANSLATIONS_TW;
        const lowerTrans = locale === 'en' ? null : MENU_LOWER_TW;
        for (const item of items) {
            if (!item || item._agTwSubmenu) continue;
            if (item._origLabel === undefined) item._origLabel = item.label || '';
            const label = item._origLabel;
            let mnemonic = '';
            let cleanLabel = label;
            const m = label.match(/&([a-zA-Z])/);
            if (m) {
                mnemonic = '(&' + m[1] + ')';
                cleanLabel = label.replace('&', '');
            }
            const normLabel = cleanLabel.replace(/…/g, '...').trim();
            if (item._origCleanLabel === undefined) item._origCleanLabel = cleanLabel;
            if (trans) {
                const hit = trans[cleanLabel] || trans[normLabel] || trans[label] || lowerTrans[normLabel.toLowerCase()];
                if (hit) item.label = hit + mnemonic;
                else if (/^Version\\s*([\\d\\.]*)$/i.test(cleanLabel)) item.label = cleanLabel.replace(/^Version\\s*([\\d\\.]*)$/i, (_m, v) => v ? '版本 ' + v : '版本');
                else item.label = label;
            } else {
                item.label = label;
            }
            if (item.submenu && item.submenu.items) translateMenu(item.submenu.items);
        }
        const helpItem = items.find(it => it && (it._origCleanLabel === 'Help' || it.role === 'help'));
        if (helpItem && helpItem.submenu && Array.isArray(helpItem.submenu.items)) {
            const subItems = helpItem.submenu.items;
            const existingIdx = subItems.findIndex(it => it && it._agTwSubmenu);
            const built = buildAgTwHelpSubmenuTemplate();
            if (existingIdx !== -1) {
                subItems[existingIdx].label = built.label;
                if (subItems[existingIdx].submenu && Array.isArray(subItems[existingIdx].submenu.items)) {
                    subItems[existingIdx].submenu.items = built.submenu;
                }
            } else if (typeof helpItem.submenu.append === 'function' && electron_1 && typeof electron_1.MenuItem === 'function') {
                try {
                    const sep = new electron_1.MenuItem({ type: 'separator' });
                    sep._agTwSubmenu = true;
                    const entry = new electron_1.MenuItem(built);
                    entry._agTwSubmenu = true;
                    helpItem.submenu.append(sep);
                    helpItem.submenu.append(entry);
                } catch (_e) {}
            } else {
                subItems.push({ _agTwSubmenu: true, label: built.label, submenu: { items: built.submenu } });
            }
        }
    }
    if (menu && Array.isArray(menu.items) && !menu.items._twFindHooked) {
        menu.items._twFindHooked = true;
        const origFind = menu.items.find.bind(menu.items);
        menu.items.find = function(pred, thisArg) {
            return origFind((it, idx, arr) => {
                if (pred.call(thisArg, it, idx, arr)) return true;
                if (it && it._origLabel && pred.call(thisArg, { ...it, label: it._origLabel }, idx, arr)) return true;
                if (it && it._origCleanLabel && pred.call(thisArg, { ...it, label: it._origCleanLabel }, idx, arr)) return true;
                return false;
            });
        };
    }
    if (!electron_1.Menu._twHooked) {
        electron_1.Menu._twHooked = true;
        const origSetAppMenu = electron_1.Menu.setApplicationMenu.bind(electron_1.Menu);
        const origBuildFromTemplate = typeof electron_1.Menu.buildFromTemplate === 'function'
            ? electron_1.Menu.buildFromTemplate.bind(electron_1.Menu)
            : null;
        if (origBuildFromTemplate) {
            electron_1.Menu.buildFromTemplate = function(tpl) {
                if (Array.isArray(tpl) && !tpl._agTwTranslated) {
                    globalThis.__agTwRawMenuTemplate = cloneTemplateList(tpl);
                    const cloned = cloneTemplateList(tpl);
                    cloned._agTwTranslated = true;
                    translateTemplateList(cloned, getMenuActiveLocale());
                    return origBuildFromTemplate(cloned);
                }
                return origBuildFromTemplate(tpl);
            };
        }
        electron_1.Menu.setApplicationMenu = function(m) {
            globalThis.__agTwLastAppMenu = m;
            if (m && m.items) translateMenu(m.items);
            return origSetAppMenu(m);
        };
        globalThis.__agTwRefreshMenu = function() {
            try {
                if (Array.isArray(globalThis.__agTwRawMenuTemplate) && origBuildFromTemplate) {
                    const cloned = cloneTemplateList(globalThis.__agTwRawMenuTemplate);
                    cloned._agTwTranslated = true;
                    translateTemplateList(cloned, getMenuActiveLocale());
                    const rebuilt = origBuildFromTemplate(cloned);
                    globalThis.__agTwLastAppMenu = rebuilt;
                    origSetAppMenu(rebuilt);
                    return true;
                }
                const lastMenu = globalThis.__agTwLastAppMenu || menu;
                if (lastMenu && Array.isArray(lastMenu.items)) {
                    translateMenu(lastMenu.items);
                    origSetAppMenu(lastMenu);
                    return true;
                }
            } catch (_e) {}
            return false;
        };
    }
    translateMenu(menu.items);
    /* --- MENU TRANSLATION END --- */`;

    let menuOut = menuCleaned.replace(
        /electron_1\.Menu\.buildFromTemplate\(/g,
        '/* --- MENU TEMPLATE CAPTURE START --- */((__agTpl) => { if (Array.isArray(__agTpl) && !__agTpl._agTwTranslated) { globalThis.__agTwRawMenuTemplate = __agTpl.map(it => it && typeof it === "object" ? { ...it, submenu: Array.isArray(it.submenu) ? it.submenu.map(s => s && typeof s === "object" ? { ...s } : s) : it.submenu } : it); } return electron_1.Menu.buildFromTemplate(__agTpl); })(/* --- MENU TEMPLATE CAPTURE END --- */'
    );
    const targetStr = 'electron_1.Menu.setApplicationMenu(menu);';
    const idx = menuOut.indexOf(targetStr);
    if (idx !== -1) {
        console.log('[修改] 選單繁體中文化注入成功！');
        return menuOut.substring(0, idx) + menuTranslationJs + '\n    ' + menuOut.substring(idx);
    }
    console.warn('[警告] 未能在 menu.js 中找到選單插入點。');
    return menuOut;
}

function patchTrayJs(trayContent) {
    console.log('[修改] 正在向 tray.js 注入系統匣選單繁體中文化...');
    const trayCleaned = cleanTrayJsContent(trayContent);
    const trayTableJson = JSON.stringify({
        'No agents running': '無執行中的代理',
        'Open Antigravity': '開啟 Antigravity',
        'New Window': '開新視窗',
        'Connect to WSL': '連線至 WSL',
        'Reopen Locally': '在本機重新開啟',
        'Quit': '結束'
    });

    const targetCreate = /function\s+createTray\s*\(([^)]*)\)\s*\{/;
    const replacementCreate = (_match, args) => `function createTray(${args}) {
    /* --- TRAY TRANSLATION START --- */
    const __agTrayTable = ${trayTableJson};
    const __agGetTrayLocale = () => (globalThis.__agTwMain && typeof globalThis.__agTwMain.getLocale === 'function' ? globalThis.__agTwMain.getLocale() : 'zh-TW');
    const __agTranslateTrayLabel = (origLabel) => {
        if (!origLabel) return origLabel;
        if (__agGetTrayLocale() === 'en') return origLabel;
        if (__agTrayTable[origLabel]) return __agTrayTable[origLabel];
        if (origLabel.startsWith('Open ')) return '開啟 ' + origLabel.slice(5);
        return origLabel;
    };
    const __agFormatTrayCount = (c) => {
        if (__agGetTrayLocale() === 'en') return ((c > 0 ? String(c) : 'No') + ' agent' + (c === 1 ? '' : 's') + ' running');
        return c > 0 ? (c + ' 個代理執行中') : '無執行中的代理';
    };
    globalThis.__agTrayHelper = { translate: __agTranslateTrayLabel, formatCount: __agFormatTrayCount };
    if (typeof actions !== 'undefined' && Array.isArray(actions)) {
        for (const item of actions) {
            if (!item || !item.label) continue;
            if (!item._agOrigLabel) item._agOrigLabel = item.label;
            item.label = __agTranslateTrayLabel(item._agOrigLabel);
        }
    }
    /* --- TRAY TRANSLATION END --- */`;

    let hitCount = 0;
    let trayPatched = trayCleaned.replace(targetCreate, (...m) => {
        hitCount++;
        return replacementCreate(...m);
    });
    if (hitCount === 0) {
        console.warn('[警告] 未能在 tray.js 中找到 createTray 函式插入點。');
    }

    const dblClickTarget = /tray\.setContextMenu\(contextMenu\);/;
    const dblClickReplacement = `tray.setContextMenu(contextMenu);
    /* --- TRAY DOUBLE CLICK START --- */
    if (typeof tray !== 'undefined' && tray) {
        globalThis.__agTwRefreshTray = () => {
            try {
                if (typeof actions !== 'undefined' && Array.isArray(actions)) {
                    for (const item of actions) {
                        if (!item || !item._agOrigLabel) continue;
                        item.label = __agTranslateTrayLabel(item._agOrigLabel);
                    }
                    if (typeof electron_1 !== 'undefined' && electron_1 && electron_1.Menu && typeof electron_1.Menu.buildFromTemplate === 'function') {
                        const rebuilt = electron_1.Menu.buildFromTemplate(actions);
                        if (typeof lastAgentCount === 'number') {
                            const ci = rebuilt.items?.find((it) => it && it.id === 'running-agents');
                            if (ci) ci.label = __agFormatTrayCount(lastAgentCount);
                        }
                        if (typeof tray.setContextMenu === 'function') tray.setContextMenu(rebuilt);
                        return true;
                    }
                }
                if (typeof contextMenu !== 'undefined' && contextMenu && Array.isArray(contextMenu.items)) {
                    for (const it of contextMenu.items) {
                        if (!it) continue;
                        if (typeof it._agLastCount === 'number') it.label = __agFormatTrayCount(it._agLastCount);
                        else if (it._agOrigLabel) it.label = __agTranslateTrayLabel(it._agOrigLabel);
                    }
                    if (typeof tray.setContextMenu === 'function') tray.setContextMenu(contextMenu);
                    return true;
                }
            } catch (_e) {}
            return false;
        };
    }
    if (typeof actions !== 'undefined' && Array.isArray(actions) && typeof tray !== 'undefined' && tray && typeof tray.on === 'function') {
        const openAction = actions.find(item => item && typeof item.click === 'function' && !['Quit', '結束'].includes(item._agOrigLabel || item.label));
        if (openAction) {
            tray.on('double-click', () => {
                const wins = electron_1.BrowserWindow.getAllWindows();
                if (wins.length > 0 && wins[0].isMinimized()) wins[0].restore();
                openAction.click();
            });
        }
    }
    /* --- TRAY DOUBLE CLICK END --- */`;
    trayPatched = trayPatched.replace(dblClickTarget, () => {
        hitCount++;
        return dblClickReplacement;
    });

    // Antigravity 2.40.0+: formatRunningAgentsLabel(count)
    const formatFnRegex = /function\s+formatRunningAgentsLabel\s*\(\s*count\s*\)\s*\{[\s\S]*?return\s*\([\s\S]*?' running'\);\s*\}/;
    if (formatFnRegex.test(trayPatched)) {
        trayPatched = trayPatched.replace(formatFnRegex, (match) => {
            hitCount++;
            const replacement = `function formatRunningAgentsLabel(count) {
    const en = ((count > 0 ? \`\${count}\` : 'No') + ' agent' + (count === 1 ? '' : 's') + ' running');
    const tw = count > 0 ? \`\${count} 個代理執行中\` : '無執行中的代理';
    return (typeof globalThis !== 'undefined' && typeof globalThis.__agTwPick === 'function') ? globalThis.__agTwPick(en, tw) : tw;
}`;
            return `/* --- TRAY COUNT START:${Buffer.from(match, 'utf8').toString('base64')} --- */ ${replacement} /* --- TRAY COUNT END --- */`;
        });
    } else {
        // 相容 2.39.x 舊版直接賦值寫法
        const countRegex = /countItem\.label\s*=\s*\([^;]{0,300}' running';/g;
        const replacementCount = `countItem._agLastCount = count; countItem.label = (typeof globalThis !== 'undefined' && typeof globalThis.__agTwPick === 'function') ? globalThis.__agTwPick((count > 0 ? count + ' agents' : 'No agents') + ' running', count > 0 ? \`\${count} 個代理執行中\` : '無執行中的代理') : (count > 0 ? \`\${count} 個代理執行中\` : '無執行中的代理');`;
        trayPatched = trayPatched.replace(countRegex, (match) => {
            hitCount++;
            return `/* --- TRAY COUNT START:${Buffer.from(match, 'utf8').toString('base64')} --- */ ${replacementCount} /* --- TRAY COUNT END --- */`;
        });
    }

    const targetInsert = /function\s+insertTrayMenuItem\s*\(\s*position\s*,\s*options\s*\)\s*\{/;
    const replacementInsert = `function insertTrayMenuItem(position, options) {
    /* --- TRAY INSERT TRANSLATION START --- */
    if (options && options.label) {
        const origLabel = options._agOrigLabel || options.label;
        const translated = (globalThis.__agTrayHelper && typeof globalThis.__agTrayHelper.translate === 'function')
            ? globalThis.__agTrayHelper.translate(origLabel)
            : origLabel;
        options = { ...options, _agOrigLabel: origLabel, label: translated };
    }
    /* --- TRAY INSERT TRANSLATION END --- */`;
    trayPatched = trayPatched.replace(targetInsert, () => {
        hitCount++;
        return replacementInsert;
    });

    if (hitCount > 0) {
        console.log(`[修改] 系統匣選單繁體中文化注入成功（${hitCount} 處）！`);
    } else {
        console.warn('[警告] 未能在 tray.js 中命中任何系統匣注入點。');
    }
    return trayPatched;
}

function patchLoadingOverlayJs(loadingContent) {
    // Antigravity 2.40.0+ 的載入畫面改為純動態 SVG Logo，不含文字節點，直接略過
    if (!loadingContent.includes('<div class="text">')) {
        return loadingContent;
    }
    console.log('[修改] 正在向 loadingOverlay.js 注入載入頁繁體中文化...');
    const dynamicText = `<div class="text">${(typeof globalThis!=='undefined'&&typeof globalThis.__agTwPick==='function')?globalThis.__agTwPick('Loading Antigravity','正在載入 Antigravity…'):'正在載入 Antigravity…'}</div>`;
    return loadingContent.replace('<div class="text">Loading Antigravity</div>', dynamicText);
}

function isSafeLaunchArg(raw) {
    if (typeof raw !== 'string') return false;
    const m = raw.match(/^--(remote-debugging-port|remote-debugging-address|force-device-scale-factor)=([^\s"']+)$/);
    if (!m) return false;
    const key = m[1];
    const val = m[2];
    if (key === 'remote-debugging-port') {
        if (!/^\d{1,5}$/.test(val)) return false;
        const port = Number(val);
        return Number.isInteger(port) && port >= 0 && port <= 65535;
    }
    if (key === 'remote-debugging-address') {
        return val === '127.0.0.1' || val === 'localhost' || val === '::1';
    }
    if (key === 'force-device-scale-factor') {
        if (!/^\d+(?:\.\d+)?$/.test(val)) return false;
        const n = Number(val);
        return Number.isFinite(n) && n > 0 && n <= 10;
    }
    return false;
}

function extractSafeLaunchArgsFromArgv(argv) {
    const list = Array.isArray(argv) ? argv : [];
    const out = [];
    const seen = new Set();
    const valueFlags = ['--remote-debugging-port', '--remote-debugging-address', '--force-device-scale-factor'];
    for (let i = 0; i < list.length; i++) {
        const item = String(list[i] || '').trim();
        let candidate = null;
        if (item.includes('=')) {
            candidate = item;
        } else if (valueFlags.includes(item) && i + 1 < list.length) {
            candidate = `${item}=${String(list[++i] || '').trim()}`;
        }
        if (candidate && isSafeLaunchArg(candidate) && !seen.has(candidate)) {
            seen.add(candidate);
            out.push(candidate);
        }
    }
    return out;
}

function cleanUpdaterJsContent(content) {
    return content.replace(/(?:\r?\n)*\/\* --- UPDATER AUTOHEAL START --- \*\/[\s\S]*?\/\* --- UPDATER AUTOHEAL END --- \*\//g, '');
}

function buildUpdaterAutoHealHook(hookOptions) {
    const repoRoot = String(hookOptions.repoRoot);
    const nodePath = String(hookOptions.nodePath);
    return `/* --- UPDATER AUTOHEAL START --- */
(() => {
    if (process.platform !== 'win32') return;
    if (Array.isArray(process.argv) && process.argv.includes('--headless')) return;
    let updater;
    try {
        updater = require('electron-updater').autoUpdater;
    } catch (_e) {
        return;
    }
    if (!updater || typeof updater.install !== 'function' || updater.__agTwAutoHealWrapped) return;
    updater.__agTwAutoHealWrapped = true;

    const origInstall = updater.install.bind(updater);
    const DEFAULT_REPO_ROOT = ${JSON.stringify(repoRoot)};
    const DEFAULT_NODE_PATH = ${JSON.stringify(nodePath)};

    const resolveHelperPaths = (installDir, fsMod, pathMod, osMod) => {
        let repo = DEFAULT_REPO_ROOT;
        let nodeExe = DEFAULT_NODE_PATH;
        try {
            const baseDir = process.env.APPDATA || process.env.LOCALAPPDATA || pathMod.join(osMod.homedir(), 'AppData', 'Roaming');
            const prefsPath = pathMod.join(baseDir, 'Antigravity', 'localization-prefs.json');
            if (fsMod.existsSync(prefsPath)) {
                const raw = JSON.parse(fsMod.readFileSync(prefsPath, 'utf8'));
                const entry = raw && raw[pathMod.resolve(installDir).toLowerCase()];
                if (entry && typeof entry === 'object') {
                    if (typeof entry.repoRoot === 'string' && fsMod.existsSync(pathMod.join(entry.repoRoot, 'scripts', 'ensure_localized.js'))) {
                        repo = entry.repoRoot;
                    }
                    if (typeof entry.nodePath === 'string' && fsMod.existsSync(entry.nodePath)) {
                        nodeExe = entry.nodePath;
                    }
                }
            }
        } catch (_e) {}
        return {
            repo,
            nodeExe,
            ensureScript: pathMod.join(repo, 'scripts', 'ensure_localized.js'),
            engineScript: pathMod.join(repo, 'localization_engine.js')
        };
    };

    const extractSafeLaunchArgs = (argv) => {
        const list = Array.isArray(argv) ? argv : [];
        const out = [];
        const seen = new Set();
        const isSafe = (raw) => {
            const m = String(raw || '').match(/^--(remote-debugging-port|remote-debugging-address|force-device-scale-factor)=([^\\s"']+)$/);
            if (!m) return false;
            const key = m[1];
            const val = m[2];
            if (key === 'remote-debugging-port') {
                if (!/^\\d{1,5}$/.test(val)) return false;
                const port = Number(val);
                return Number.isInteger(port) && port >= 0 && port <= 65535;
            }
            if (key === 'remote-debugging-address') {
                return val === '127.0.0.1' || val === 'localhost' || val === '::1';
            }
            if (key === 'force-device-scale-factor') {
                if (!/^\\d+(?:\\.\\d+)?$/.test(val)) return false;
                const n = Number(val);
                return Number.isFinite(n) && n > 0 && n <= 10;
            }
            return false;
        };
        const valueFlags = ['--remote-debugging-port', '--remote-debugging-address', '--force-device-scale-factor'];
        for (let i = 0; i < list.length; i++) {
            const item = String(list[i] || '').trim();
            let candidate = null;
            if (item.includes('=')) {
                candidate = item;
            } else if (valueFlags.includes(item) && i + 1 < list.length) {
                candidate = item + '=' + String(list[++i] || '').trim();
            }
            if (candidate && isSafe(candidate) && !seen.has(candidate)) {
                seen.add(candidate);
                out.push(candidate);
            }
        }
        return out;
    };

    updater.install = function(isSilent = false, isForceRunAfter = false) {
        if (this.quitAndInstallCalled || !this.installerPath) {
            return origInstall(isSilent, isForceRunAfter);
        }
        try {
            const pathMod = require('path');
            const osMod = require('os');
            const cpMod = require('child_process');
            let fsMod;
            try { fsMod = require('original-fs'); } catch (_e) { fsMod = require('fs'); }

            const installDir = pathMod.dirname(process.execPath);
            const asarPath = pathMod.join(installDir, 'resources', 'app.asar');
            const helper = resolveHelperPaths(installDir, fsMod, pathMod, osMod);
            const ready = fsMod.existsSync(asarPath)
                && fsMod.existsSync(helper.nodeExe)
                && fsMod.statSync(helper.nodeExe).isFile()
                && fsMod.existsSync(helper.ensureScript)
                && fsMod.existsSync(helper.engineScript);
            if (!ready) {
                return origInstall(isSilent, isForceRunAfter);
            }

            let preAsar = '';
            try {
                const st = fsMod.statSync(asarPath);
                if (st.isFile()) preAsar = st.size + ':' + st.mtimeMs;
            } catch (_e) {}

            const shouldRelaunch = !isSilent || Boolean(isForceRunAfter);
            const args = [
                helper.ensureScript,
                '--after-update',
                '--install-dir', installDir,
                '--parent-pid', String(process.pid)
            ];
            if (preAsar) args.push('--pre-asar', preAsar);
            if (this.installerPath) args.push('--installer', String(this.installerPath));
            if (shouldRelaunch) {
                args.push('--relaunch');
                for (const flag of extractSafeLaunchArgs(process.argv)) {
                    args.push('--launch-arg=' + flag);
                }
            }

            const child = cpMod.spawn(helper.nodeExe, args, {
                cwd: helper.repo,
                detached: true,
                stdio: 'ignore',
                windowsHide: true
            });
            if (!child || typeof child.pid !== 'number' || child.pid <= 0) {
                return origInstall(isSilent, isForceRunAfter);
            }
            child.on('error', () => {});
            child.unref();

            const ok = origInstall(true, false);
            if (!ok) {
                try { process.kill(child.pid); } catch (_e) {}
            }
            return ok;
        } catch (err) {
            console.warn('[中文化] 更新自動恢復掛鉤退回官方原版安裝:', err && err.message ? err.message : err);
            return origInstall(isSilent, isForceRunAfter);
        }
    };
})();
/* --- UPDATER AUTOHEAL END --- */`;
}

function patchUpdaterJs(updaterContent, hookOptions = null) {
    console.log('[修改] 正在向 updater.js 注入更新視窗繁體中文化...');
    const cleaned = cleanUpdaterJsContent(updaterContent);
    const pickExpr = (en, tc) => `(typeof globalThis!=='undefined'&&typeof globalThis.__agTwPick==='function'?globalThis.__agTwPick(${en},${tc}):${tc})`;
    const targetOptions = `                title: 'Check for Updates',
                message: 'No updates available',
                buttons: ['OK'],`;
    const replacementOptions = `                title: ${pickExpr("'Check for Updates'", "'檢查更新'")},
                message: ${pickExpr("'No updates available'", "'目前沒有可用的更新'")},
                buttons: ${pickExpr("['OK']", "['確定']")},`;

    let out = cleaned
        .replace(targetOptions, replacementOptions)
        .replace('MenuUpdateStep["CheckForUpdates"] = "Check for Updates";', `MenuUpdateStep["CheckForUpdates"] = ${pickExpr('"Check for Updates"', '"檢查更新"')};`)
        .replace('MenuUpdateStep["CheckingForUpdates"] = "Checking for Updates...";', `MenuUpdateStep["CheckingForUpdates"] = ${pickExpr('"Checking for Updates..."', '"正在檢查更新..."')};`)
        .replace('MenuUpdateStep["DownloadingUpdate"] = "Downloading Update...";', `MenuUpdateStep["DownloadingUpdate"] = ${pickExpr('"Downloading Update..."', '"正在下載更新..."')};`)
        .replace('MenuUpdateStep["RestartToUpdate"] = "Restart to Update";', `MenuUpdateStep["RestartToUpdate"] = ${pickExpr('"Restart to Update"', '"重新啟動以更新"')};`);

    if (out !== cleaned) {
        console.log('[修改] 更新視窗繁體中文化注入成功！');
    } else {
        console.warn('[警告] 未能在 updater.js 中找到更新視窗插入點。');
    }

    if (hookOptions && hookOptions.repoRoot && hookOptions.nodePath) {
        out = out.replace(/[\r\n]+$/, '') + '\n' + buildUpdaterAutoHealHook(hookOptions);
        console.log('[修改] 已向 updater.js 注入更新後自動恢復繁體中文化掛鉤！');
    }
    return out;
}

const MAIN_PROCESS_TEXT_TABLES = {
    "dist/main.js": [
        [
            "buttons: ['Cancel', 'Quit'],",
            "buttons: ['取消', '結束'],"
        ],
        [
            "title: 'Confirm Quit',",
            "title: '確認結束',"
        ],
        [
            "message: 'Are you sure you want to quit?',",
            "message: '確定要結束嗎？',"
        ],
        [
            "detail: 'There may be agents or background tasks running.',",
            "detail: '目前可能有代理或背景任務正在執行。',"
        ],
        [
            "label: 'New Window',",
            "label: '開新視窗',"
        ],
        [
            "showErrorBox('Binary not found', msg)",
            "showErrorBox('找不到可執行檔', msg)"
        ],
        [
            "showErrorBox('WSL setup failed', msg)",
            "showErrorBox('WSL 設定失敗', msg)"
        ],
        [
            "showErrorBox('Startup failed', msg)",
            "showErrorBox('啟動失敗', msg)"
        ],
        [
            "title: 'WSL distro not found',",
            "title: '找不到 WSL 發行版',"
        ],
        [
            "message: `The WSL distro \"${WSL_DISTRO}\" is no longer installed.`,",
            "message: `WSL 發行版 \"${WSL_DISTRO}\" 已未安裝。`,"
        ],
        [
            "detail: 'Antigravity opened on Windows instead.',",
            "detail: 'Antigravity 已改為在 Windows 上開啟。',"
        ],
        [
            "`Failed to install the server into WSL distro \"${WSL_DISTRO}\":\\n${err.message}`",
            "`無法將伺服器安裝到 WSL 發行版「${WSL_DISTRO}」：\\n${err.message}`"
        ]
    ],
    "dist/ipcHandlers.js": [
        [
            "showErrorBox('Cannot open folder', t.error)",
            "showErrorBox('無法開啟資料夾', t.error)"
        ],
        [
            "message: 'Folder is on the Windows filesystem',",
            "message: '資料夾位於 Windows 檔案系統中',"
        ],
        [
            "title: 'Open workspace',",
            "title: '開啟工作區',"
        ],
        [
            "title: 'Open workspaces',",
            "title: '開啟工作區',"
        ],
        [
            "title: 'Select Download Folder',",
            "title: '選取下載資料夾',"
        ]
    ],
    "dist/remote/remoteManager.js": [
        [
            "title: 'Choose an SSH config file',",
            "title: '選取 SSH 設定檔',"
        ],
        [
            "buttons: ['Stop Server', 'Cancel'],",
            "buttons: ['停止伺服器', '取消'],"
        ],
        [
            "title: 'Stop SSH server',",
            "title: '停止 SSH 伺服器',"
        ],
        [
            "message: `Stop the Antigravity server on ${entry.label}?`,",
            "message: `要停止 ${entry.label} 上的 Antigravity 伺服器嗎？`,"
        ],
        [
            "'Agents running on this host will stop and its window will close. '",
            "'此主機上執行的代理將會停止，視窗也會關閉。'"
        ],
        [
            "'The server starts again the next time you connect.'",
            "'下次連線時會重新啟動伺服器。'"
        ],
        [
            "message: `Not connected to ${label}`,",
            "message: `尚未連線至 ${label}`,"
        ],
        [
            "detail: 'Reconnect first, then stop its server.',",
            "detail: '請先重新連線，再停止其伺服器。',"
        ],
        [
            "title: 'SSH connection failed',",
            "title: 'SSH 連線失敗',"
        ],
        [
            "buttons: ['Sign In', 'Cancel'],",
            "buttons: ['登入', '取消'],"
        ],
        [
            "title: 'Sign in',",
            "title: '登入',"
        ],
        [
            "message: `Sign in to your organization for ${entry.label}?`,",
            "message: `是否登入 ${entry.label} 的組織？`,"
        ],
        [
            "'Continue only if you just chose to sign in with your organization '",
            "'僅在您剛才選擇透過組織登入時才繼續。'"
        ],
        [
            "`in this window. ${entry.label} will get access to your `",
            "`繼續後，${entry.label} 將取得權限，可存取您的`"
        ],
        [
            "\"organization's Google Cloud account.\\n\"",
            "\"所屬組織的 Google Cloud 帳戶。\\n\""
        ],
        [
            "`Workforce pool: ${names[1]}  Provider: ${names[2]}`",
            "`Workforce 集區：${names[1]}  提供者：${names[2]}`"
        ],
        [
            "`Identity provider: ${provider}`",
            "`身分提供者：${provider}`"
        ],
        [
            "message: `${name} can't be the SSH config file`,",
            "message: `${name} 無法作為 SSH 設定檔`,"
        ],
        [
            "title: 'Choose another SSH config file',",
            "title: '選取其他 SSH 設定檔',"
        ],
        [
            "buttons: ['Choose Another File…', 'Cancel'],",
            "buttons: ['選取其他檔案…', '取消'],"
        ],
        [
            "title: 'Could not restart the SSH server',",
            "title: '無法重新啟動 SSH 伺服器',"
        ],
        [
            "message: `${entry.label} still runs Antigravity server ${running}.`,",
            "message: `${entry.label} 仍在執行 Antigravity 伺服器 ${running}。`,"
        ],
        [
            "buttons: ['Allow', \"Don't Allow\"],",
            "buttons: ['允許', '不允許'],"
        ],
        [
            "title: 'Microphone access',",
            "title: '麥克風存取權限',"
        ],
        [
            "message: `Allow ${label} to use your microphone?`,",
            "message: `允許 ${label} 使用您的麥克風嗎？`,"
        ],
        [
            "detail: `The page in this window comes from ${label}. If you allow it, that ` +",
            "detail: `此視窗中的頁面來自 ${label}。如果您允許，只要其任一` +"
        ],
        [
            "\"host can use this computer's microphone for voice whenever one of \" +",
            "\"視窗處於開啟狀態，該主機即可使用此電腦的麥克風進行語音輸入。\" +"
        ],
        [
            "'its windows is open. Antigravity asks again after you quit it.',",
            "'結束 Antigravity 後，下次將會重新詢問。',"
        ],
        [
            "buttons: ['Continue', 'Cancel'],",
            "buttons: ['繼續', '取消'],"
        ],
        [
            "message: `Finish this sign-in on ${entry.label}?`,",
            "message: `要在 ${entry.label} 上完成此次登入嗎？`,"
        ],
        [
            "detail: `Continue only if you just chose to sign in from the ${entry.label} ` +",
            "detail: `僅在您剛才選擇從 ${entry.label} 視窗登入時才繼續。` +"
        ],
        [
            "'window. Your browser opens the sign-in page; once you sign in, ' +",
            "'您的瀏覽器將會開啟登入頁面；完成登入後，' +"
        ],
        [
            "`${entry.label} gets access to that account.\\n` +",
            "`${entry.label} 將取得該帳戶的存取權限。\\n` +"
        ],
        [
            "`Sign-in page: ${(0, types_1.sanitizeRemoteText)(new URL(origin).host, 200)}`,",
            "`登入頁面：${(0, types_1.sanitizeRemoteText)(new URL(origin).host, 200)}`,"
        ],
        [
            "buttons: ['Take Over', 'Cancel'],",
            "buttons: ['接管', '取消'],"
        ],
        [
            "title: 'Shared home directory',",
            "title: '共用家目錄',"
        ],
        [
            "? `This window's Antigravity server runs on ${host}, another machine that shares your home directory.`",
            "? `此視窗的 Antigravity 伺服器正在 ${host} 上執行（另一台共用您家目錄的機器）。`"
        ],
        [
            "? `Your Antigravity server runs on ${host}, another machine that shares your home directory.`",
            "? `您的 Antigravity 伺服器正在 ${host} 上執行（另一台共用您家目錄的機器）。`"
        ],
        [
            ": `${host}, another machine that shares your home directory, started your Antigravity server.`,",
            ": `${host}（另一台共用您家目錄的機器）啟動了您的 Antigravity 伺服器。`,"
        ],
        [
            "? `${label} reached ${here} this time. Cancel and reconnect to try again for ${host}, or take over to stop the server on ${host}, and its agents, and run it on ${here} instead.`",
            "? `${label} 本次連線至 ${here}。您可以取消並重新連線以再次嘗試連線 ${host}，或選擇「接管」以停止 ${host} 上的伺服器及其代理，改為在 ${here} 上執行。`"
        ],
        [
            "? `${label} reached ${here}. Take over to stop the server on ${host}, and its agents, and run it on ${here} instead. To keep it running, connect to ${host}.`",
            "? `${label} 已連線至 ${here}。選擇「接管」將停止 ${host} 上的伺服器及其代理，改為在 ${here} 上執行。若要保持其執行，請連線至 ${host}。`"
        ],
        [
            ": `${label} reached ${here}. Take over only if that server no longer runs, for example if ${host} was shut down or replaced: if it still runs, both servers would write the same files. To check, connect to ${host}.`,",
            ": `${label} 已連線至 ${here}。僅在確認該伺服器已停止執行（例如 ${host} 已關機或被取代）時才選擇「接管」：若它仍在執行，兩個伺服器將會同時寫入相同的檔案。若要確認，請連線至 ${host}。`,"
        ],
        [
            "const what = terminals === 0 ? 'agent or task' : 'agent, task or terminal';",
            "const what = terminals === 0 ? '代理或任務' : '代理、任務或終端機';"
        ],
        [
            "buttons: ['Restart', 'Later'],",
            "buttons: ['重新啟動', '稍後'],"
        ],
        [
            "title: 'Restart SSH server',",
            "title: '重新啟動 SSH 伺服器',"
        ],
        [
            "message: `${label} is running server ${running}; this app is ${expected}. Restart the server now?`,",
            "message: `${label} 正在執行伺服器 ${running}，目前應用程式版本為 ${expected}。是否立即重新啟動伺服器？`,"
        ],
        [
            "detail: `Any ${what} still running on it stops. The server starts again with this app's version.`,",
            "detail: `其上仍在執行的任何${what}都將停止。伺服器將以目前應用程式版本重新啟動。`,"
        ],
        [
            "'Could not restart the SSH server'",
            "'無法重新啟動 SSH 伺服器'"
        ],
        [
            "'Could not stop the SSH server'",
            "'無法停止 SSH 伺服器'"
        ],
        [
            "'Sign-in failed'",
            "'登入失敗'"
        ],
        [
            "'Connection cancelled.'",
            "'已取消連線。'"
        ]
    ],
    "dist/remote/sshPrompts.js": [
        [
            "<html lang=\"en\"",
            "<html lang=\"zh-TW\""
        ],
        [
            "message: confirm ? `${label} asks:` : 'Touch your security key',",
            "message: confirm ? `${label} 詢問：` : '請輕觸您的安全金鑰',"
        ],
        [
            "const TOUCH_TITLE = 'Touch your security key';",
            "const TOUCH_TITLE = '請輕觸您的安全金鑰';"
        ],
        [
            "<p class=\"context\">Connecting to <span id=\"label\"></span></p>",
            "<p class=\"context\">正在連線至 <span id=\"label\"></span></p>"
        ],
        [
            "buttons: confirm ? ['Yes', 'No'] : ['Cancel'],",
            "buttons: confirm ? ['是', '否'] : ['取消'],"
        ],
        [
            ">Asked again: your last answer may not have worked.<",
            ">再次詢問：您上次的回答可能無效。<"
        ],
        [
            ">That's too long.<",
            ">輸入內容過長。<"
        ],
        [
            ">Cancel</button>",
            ">取消</button>"
        ],
        [
            ">Continue</button>",
            ">繼續</button>"
        ],
        [
            "(who) => (isAccount(who) ? ['Password', who] : undefined),",
            "(who) => (isAccount(who) ? ['密碼', who] : undefined),"
        ],
        [
            "(who) => (isAccount(who) ? ['Current password', who] : undefined),",
            "(who) => (isAccount(who) ? ['目前密碼', who] : undefined),"
        ],
        [
            "(who) => (isAccount(who) ? ['New password', who] : undefined),",
            "(who) => (isAccount(who) ? ['新密碼', who] : undefined),"
        ],
        [
            "(who) => (isAccount(who) ? ['Confirm new password', who] : undefined),",
            "(who) => (isAccount(who) ? ['確認新密碼', who] : undefined),"
        ],
        [
            "['Passphrase', baseName(key)]",
            "['金鑰密碼', baseName(key)]"
        ],
        [
            "? `${asked[0]} for ${hostPromptsMarked ? asked[1] : label}`",
            "? `${hostPromptsMarked ? asked[1] : label} 的${asked[0]}`"
        ],
        [
            "? `Trust ${hostName(host.split(' (')[0])}?`",
            "? `信任 ${hostName(host.split(' (')[0])}？`"
        ],
        [
            "? `Connect to ${hostName(host)} anyway?`",
            "? `仍要連線至 ${hostName(host)} 嗎？`"
        ],
        [
            "return 'Accept updated host keys?';",
            "return '接受更新的主機金鑰嗎？';"
        ],
        [
            "return key ? `Add ${baseName(key.split(' (')[0])} to ssh-agent?` : undefined;",
            "return key ? `要將 ${baseName(key.split(' (')[0])} 新增至 ssh-agent 嗎？` : undefined;"
        ],
        [
            "return `Question from ${who}`;",
            "return `來自 ${who} 的詢問`;"
        ],
        [
            "return `Verification code for ${who}`;",
            "return `${who} 的驗證碼`;"
        ],
        [
            "return `Password for ${who}`;",
            "return `${who} 的密碼`;"
        ],
        [
            "return /\\bpin\\b/i.test(text) ? `PIN for ${who}` : `Sign in to ${who}`;",
            "return /\\bpin\\b/i.test(text) ? `${who} 的 PIN` : `登入 ${who}`;"
        ]
    ],
    "dist/deviceChooser.js": [
        [
            "hid: 'HID device',",
            "hid: 'HID 裝置',"
        ],
        [
            "usb: 'USB device',",
            "usb: 'USB 裝置',"
        ],
        [
            "serial: 'serial port',",
            "serial: '序列埠裝置',"
        ],
        [
            "'Unknown device'",
            "'未知裝置'"
        ],
        [
            "title: 'Connect a device',",
            "title: '連線裝置',"
        ],
        [
            "message: `${origin} wants to connect to a ${KIND_NOUNS[kind]}`,",
            "message: `${origin} 想要連線至 ${KIND_NOUNS[kind]}`,"
        ],
        [
            "? 'Select a device:'",
            "? '請選取裝置：'"
        ],
        [
            ": 'No compatible devices found.',",
            ": '找不到相容的裝置。',"
        ],
        [
            "buttons: [...snapshot.map(({ label }) => label), 'Cancel'],",
            "buttons: [...snapshot.map(({ label }) => label), '取消'],"
        ]
    ],
    "dist/webauthn.js": [
        [
            "details.relyingPartyId || 'this site'",
            "details.relyingPartyId || '目前網站'"
        ],
        [
            "title: 'Choose a Passkey',",
            "title: '選擇通行金鑰 (Passkey)',"
        ],
        [
            "message: `Sign in to ${rpLabel}`,",
            "message: `登入 ${rpLabel}`,"
        ],
        [
            "detail: 'Select a passkey account to continue:',",
            "detail: '請選取通行金鑰帳戶以繼續：',"
        ],
        [
            "buttons: [...accountLabels, 'Cancel'],",
            "buttons: [...accountLabels, '取消'],"
        ]
    ],
    "dist/webviewPopupSecurity.js": [
        [
            "insecure: 'Not secure',",
            "insecure: '不安全',"
        ],
        [
            "dangerous: '⚠ Not secure',",
            "dangerous: '⚠ 不安全',"
        ],
        [
            "'Your connection to this site is not secure',",
            "'您與此網站的連線不安全',"
        ],
        [
            "'You should not enter any sensitive information on this site (for '",
            "'請勿在此網站輸入任何機密資訊（例如'"
        ],
        [
            "'example, passwords or credit cards), because it could be stolen by '",
            "'密碼或信用卡號碼），因為這些資訊可能會遭'"
        ],
        [
            "'attackers.',",
            "'攻擊者竊取。',"
        ],
        [
            "'Connection is secure',",
            "'連線安全',"
        ],
        [
            "'Your information (for example, passwords or credit card numbers) is '",
            "'您的資訊（例如密碼或信用卡號碼）傳送至此網站時'"
        ],
        [
            "'private when it is sent to this site.',",
            "'均為私密傳輸。',"
        ],
        [
            "['Connection security information is not available for this page']",
            "['無法取得此頁面的連線安全資訊']"
        ],
        [
            ": 'unknown'",
            ": '未知'"
        ],
        [
            "'Certificate is valid' : 'Certificate details'",
            "'憑證有效' : '憑證詳細資料'"
        ],
        [
            "`Error: ${state.certificateError}`",
            "`錯誤：${state.certificateError}`"
        ],
        [
            "`Issued to: ${certificate.subjectName}`",
            "`核發給：${certificate.subjectName}`"
        ],
        [
            "`Issued by: ${certificate.issuer}`",
            "`核發者：${certificate.issuer}`"
        ],
        [
            "`Valid from: ${formatDate(certificate.validFromMs)}`",
            "`有效起始日期：${formatDate(certificate.validFromMs)}`"
        ],
        [
            "`Valid until: ${formatDate(certificate.validToMs)}`",
            "`有效截止日期：${formatDate(certificate.validToMs)}`"
        ],
        [
            "`Protocol: ${certificate.protocol}`",
            "`通訊協定：${certificate.protocol}`"
        ],
        [
            "(state.url || 'This page')",
            "(state.url || '目前頁面')"
        ],
        [
            "label: 'Connection info…',",
            "label: '連線資訊…',"
        ],
        [
            "title: 'Connection info',",
            "title: '連線資訊',"
        ],
        [
            "buttons: ['OK'],",
            "buttons: ['確定'],"
        ]
    ],
    "dist/provisionSplash.js": [
        [
            "<div>Setting up WSL: ${escapeHtml(distro)}</div>",
            "<div>正在設定 WSL：${escapeHtml(distro)}</div>"
        ]
    ],
    "dist/ideInstall/wizardHtml.js": [
        [
            "<html lang=\"en\"",
            "<html lang=\"zh-TW\""
        ],
        [
            "<title>Welcome to Antigravity</title>",
            "<title>歡迎使用 Antigravity</title>"
        ],
        [
            ">Setting up…</div>",
            ">正在設定…</div>"
        ],
        [
            "<h1>Welcome to the new Antigravity!</h1>",
            "<h1>歡迎使用全新 Antigravity！</h1>"
        ],
        [
            "<p>Antigravity has been redesigned to put agents first with new capabilities. If you'd still like a code editor, you can download it as a separate app named <b>Antigravity IDE</b>.</p>",
            "<p>Antigravity 經過全新設計，以代理為核心並帶來全新功能。如果您仍需要程式碼編輯器，可將其作為名為 <b>Antigravity IDE</b> 的獨立應用程式下載。</p>"
        ],
        [
            "<span>Download the Antigravity IDE</span>",
            "<span>下載 Antigravity IDE</span>"
        ],
        [
            ">Explore the new Antigravity</button>",
            ">探索全新 Antigravity</button>"
        ]
    ],
    "dist/remote/disconnectedPage.js": [
        [
            "<html lang=\"en\"",
            "<html lang=\"zh-TW\""
        ],
        [
            "reconnect: 'Reconnect',",
            "reconnect: '重新連線',"
        ],
        [
            "stop: 'Stop Server',",
            "stop: '停止伺服器',"
        ],
        [
            "close: 'Close',",
            "close: '關閉',"
        ],
        [
            "? 'Restarting…'",
            "? '正在重新啟動…'"
        ],
        [
            "? 'Reconnecting…'",
            "? '正在重新連線…'"
        ],
        [
            ": 'Disconnected';",
            ": '已中斷連線';"
        ],
        [
            "? `Restarting the Antigravity server on ${host}…`",
            "? `正在重新啟動 ${host} 上的 Antigravity 伺服器…`"
        ],
        [
            "? `Reconnecting to ${host}…`",
            "? `正在重新連線至 ${host}…`"
        ],
        [
            ": `Disconnected from ${host}`;",
            ": `已中斷與 ${host} 的連線`;"
        ],
        [
            "? 'This window opens it again once it has started.'",
            "? '伺服器啟動完成後，此視窗將自動重新開啟。'"
        ],
        [
            "? `Its server on ${host} stopped, and its agents with it.`",
            "? `其在 ${host} 上的伺服器已停止，相關的代理也已隨之停止。`"
        ],
        [
            ": `Agents keep running on ${host}.`",
            ": `代理仍在 ${host} 上繼續執行。`"
        ],
        [
            "? `Its agents on ${host} stopped with it.`",
            "? `其在 ${host} 上的代理已隨之停止。`"
        ],
        [
            ": `Agents keep running on ${host} unless its server stopped.`;",
            ": `除非其伺服器已停止，否則代理仍在 ${host} 上繼續執行。`;"
        ]
    ],
    "dist/remote/signInCallback.js": [
        [
            "<html lang=\"en\"",
            "<html lang=\"zh-TW\""
        ],
        [
            "const SIGNED_IN = page('You have successfully authenticated.', 'You can close this tab and return to Antigravity.');",
            "const SIGNED_IN = page('您已成功完成身分驗證。', '您可以關閉此分頁並返回 Antigravity。');"
        ],
        [
            "return page(\"Sign-in didn't finish\", `Antigravity couldn't reach ${host} to finish signing in. ` +",
            "return page('登入未完成', `Antigravity 無法連線至 ${host} 以完成登入。` +"
        ],
        [
            "return page(\"Sign-in didn't finish\", 'This sign-in came back from another server than the sign-in page you ' +",
            "return page('登入未完成', '此登入回呼來自與您先前同意的登入頁不同的伺服器，' +"
        ],
        [
            "`agreed to, so Antigravity didn't pass it on to ${host}.`);",
            "`因此 Antigravity 未將其傳遞給 ${host}。`);"
        ],
        [
            "return page(\"Sign-in didn't finish\", `Antigravity on ${host} couldn't finish signing in (HTTP ${status}). ` +",
            "return page('登入未完成', `${host} 上的 Antigravity 無法完成登入 (HTTP ${status})。` +"
        ],
        [
            "'Sign in again from Antigravity.');",
            "'請從 Antigravity 重新登入。');"
        ]
    ],
    "dist/browserStream/capturePage.js": [
        [
            "<title>Browser Stream Capture</title>",
            "<title>瀏覽器串流擷取</title>"
        ],
        [
            "'Capture session failed'",
            "'擷取工作階段失敗'"
        ]
    ],
    "dist/remote/sshErrorText.js": [
        [
            "'The connection was closed before it finished.'",
            "'連線在完成前即被關閉。'"
        ],
        [
            "`Windows SSH hosts aren't supported yet. ${sshArgs_1.LINUX_HOST_NEEDED}`",
            "`尚未支援 Windows SSH 主機。${sshArgs_1.LINUX_HOST_NEEDED}`"
        ],
        [
            "`Error code: ${err.code}\\nLogs: ${logPath()}`",
            "`錯誤代碼：${err.code}\\n記錄檔：${logPath()}`"
        ],
        [
            "`${text}\\nLogs: ${logPath()}`",
            "`${text}\\n記錄檔：${logPath()}`"
        ],
        [
            "`${label} reported: ${text}`",
            "`${label} 回報：${text}`"
        ]
    ],
    "dist/cablev2.js": [
        [
            "<html lang=\"en\">",
            "<html lang=\"zh-TW\">"
        ],
        [
            "<title>Passkeys</title>",
            "<title>通行金鑰</title>"
        ],
        [
            "<h1 class=\"sheet-title\">Passkeys</h1>",
            "<h1 class=\"sheet-title\">通行金鑰</h1>"
        ],
        [
            "<p class=\"mechanism-header\">Use your phone or tablet</p>",
            "<p class=\"mechanism-header\">使用手機或平板電腦</p>"
        ],
        [
            ">Scan this QR code with the camera on the device that has your passkey for ${safeRpId}</p>",
            ">請使用存有 ${safeRpId} 通行金鑰的裝置，以相機掃描此 QR 碼</p>"
        ],
        [
            "onclick=\"window.close()\">Cancel</button>",
            "onclick=\"window.close()\">取消</button>"
        ],
        [
            "title: 'Passkeys'",
            "title: '通行金鑰'"
        ],
        [
            "updateStatus('Connecting to your device…')",
            "updateStatus('正在連線至您的裝置…')"
        ],
        [
            "updateStatus('Verify on your device to continue…')",
            "updateStatus('請在您的裝置上完成驗證以繼續…')"
        ]
    ],
    "dist/qrEncoder.js": [
        [
            "aria-label=\"Passkey QR code\"",
            "aria-label=\"通行金鑰 QR 碼\""
        ]
    ],
    "dist/remote/sshArgs.js": [
        [
            "'Antigravity needs a Linux host on x64 or arm64 with glibc 2.26 or newer.'",
            "'Antigravity 需要使用 glibc 2.26 以上版本、x64 或 arm64 架構的 Linux 主機。'"
        ],
        [
            "`Couldn't connect to the SSH host (${String(code)}).`",
            "`無法連線至 SSH 主機（${String(code)}）。`"
        ],
        [
            "'SSH authentication failed. Check your password, code or keys, then try again.'",
            "'SSH 驗證失敗。請檢查密碼、驗證碼或金鑰，然後再試一次。'"
        ],
        [
            "'SSH authentication failed. Click Reconnect to sign in again.'",
            "'SSH 驗證失敗。請按一下「重新連線」再次登入。'"
        ],
        [
            "\"SSH authentication failed. Antigravity can't answer password or code prompts on Windows yet: set up key-based login with ssh-agent, then try again.\"",
            "'SSH 驗證失敗。Antigravity 目前在 Windows 上還無法回應密碼或驗證碼提示：請用 ssh-agent 設定金鑰登入，然後再試一次。'"
        ],
        [
            "\"That SSH host isn't valid. Enter an alias from your SSH config or a host like user@host or user@host:2222.\"",
            "'這個 SSH 主機無效。請輸入 SSH 設定中的別名，或 user@host、user@host:2222 這類主機。'"
        ],
        [
            "\"The host's SSH key is unknown or has changed. Save it with ssh in a terminal. If it changed, ask the host's owner first: the connection may be intercepted.\"",
            "'主機的 SSH 金鑰不明或已變更。請在終端機中用 ssh 儲存此金鑰。如果金鑰已變更，請先詢問主機擁有者：連線可能遭到攔截。'"
        ],
        [
            "\"The host's SSH key has changed or isn't trusted. If it changed, ask the host's owner first: the connection may be intercepted.\"",
            "'主機的 SSH 金鑰已變更或未受信任。如果金鑰已變更，請先詢問主機擁有者：連線可能遭到攔截。'"
        ],
        [
            "`Couldn't connect to the SSH host. Check its name, your network and ssh config (e.g. a ProxyCommand), and that ssh to it works in a terminal${prompts === 'no' ? ' without a prompt' : ''}.`",
            "`無法連線至 SSH 主機。請檢查主機名稱、網路與 ssh 設定（例如 ProxyCommand），並確認在終端機中${prompts === 'no' ? '不需任何提示就能' : '可以'}用 ssh 連線至該主機。`"
        ],
        [
            "\"SSH can't use your SSH config file. Fix the problem ssh reports, or choose another config file.\"",
            "'SSH 無法使用您的 SSH 設定檔。請修正 ssh 回報的問題，或選擇其他設定檔。'"
        ],
        [
            "'SSH port forwarding failed. Make sure the server allows TCP forwarding (AllowTcpForwarding) for your account, then try again.'",
            "'SSH 連接埠轉送失敗。請確認伺服器允許您的帳戶使用 TCP 轉送（AllowTcpForwarding），然後再試一次。'"
        ],
        [
            "`The SSH host isn't supported. ${exports.LINUX_HOST_NEEDED} Windows and macOS hosts aren't supported yet.`",
            "`不支援這個 SSH 主機。${exports.LINUX_HOST_NEEDED}目前尚未支援 Windows 與 macOS 主機。`"
        ],
        [
            "'Another host that shares your home directory runs the Antigravity server. Connect to that host, or connect again and choose Take Over.'",
            "'另一台共用您家目錄的主機正在執行 Antigravity 伺服器。請連線至那台主機，或重新連線並選擇「接管」。'"
        ],
        [
            "\"Couldn't install the Antigravity server on the SSH host. Make sure it has free disk space, and that it or this computer can download from the internet.\"",
            "'無法在 SSH 主機上安裝 Antigravity 伺服器。請確認主機有可用的磁碟空間，且主機或這台電腦能從網際網路下載。'"
        ],
        [
            "`The Antigravity server failed to start on the SSH host. See its log in ~/${types_1.REMOTE_INSTALL_ROOT}/data on that host.`",
            "`Antigravity 伺服器無法在 SSH 主機上啟動。請檢視該主機 ~/${types_1.REMOTE_INSTALL_ROOT}/data 中的記錄檔。`"
        ],
        [
            "'The Antigravity server on the SSH host stopped. Reconnect to start it again.'",
            "'SSH 主機上的 Antigravity 伺服器已停止。請重新連線以再次啟動。'"
        ],
        [
            "'The SSH connection closed. Check your network connection, then reconnect.'",
            "'SSH 連線已關閉。請檢查網路連線，然後重新連線。'"
        ],
        [
            "'The connection was cancelled.'",
            "'已取消連線。'"
        ],
        [
            "\"Couldn't connect to the SSH host. Try ssh to it in a terminal, and see the Antigravity log for details.\"",
            "'無法連線至 SSH 主機。請在終端機中試著用 ssh 連線，並檢視 Antigravity 記錄檔了解詳情。'"
        ]
    ],
    "dist/remote/sshConnection.js": [
        [
            "`Connecting to ${this.label}…`",
            "`正在連線至 ${this.label}…`"
        ],
        [
            "'Waiting for your answer…'",
            "'正在等待您的回應…'"
        ],
        [
            "`Uploading the Antigravity server to ${this.label}…`",
            "`正在將 Antigravity 伺服器上傳至 ${this.label}…`"
        ],
        [
            "`Connecting to the Antigravity server on ${this.label}…`",
            "`正在連線至 ${this.label} 上的 Antigravity 伺服器…`"
        ],
        [
            "`Checking ${label}…`",
            "`正在檢查 ${label}…`"
        ],
        [
            "`Waiting for another window to finish installing on ${label}…`",
            "`正在等待另一個視窗在 ${label} 上完成安裝…`"
        ],
        [
            "`Replacing an invalid server binary on ${label}…`",
            "`正在取代 ${label} 上無效的伺服器執行檔…`"
        ],
        [
            "`Downloading the Antigravity server on ${label}…`",
            "`正在 ${label} 上下載 Antigravity 伺服器…`"
        ],
        [
            "`Installed the Antigravity server on ${label}.`",
            "`已在 ${label} 上安裝 Antigravity 伺服器。`"
        ],
        [
            "`Starting the Antigravity server on ${label}…`",
            "`正在 ${label} 上啟動 Antigravity 伺服器…`"
        ],
        [
            "`Connecting to the running server on ${label}…`",
            "`正在連線至 ${label} 上執行中的伺服器…`"
        ],
        [
            "`Restarting the Antigravity server on ${label}…`",
            "`正在重新啟動 ${label} 上的 Antigravity 伺服器…`"
        ],
        [
            "`Checking whether another host still runs your Antigravity server…`",
            "`正在檢查是否仍有其他主機在執行您的 Antigravity 伺服器…`"
        ],
        [
            "`Moving the Antigravity server to ${label}…`",
            "`正在將 Antigravity 伺服器移至 ${label}…`"
        ],
        [
            "`Timed out connecting to ${this.label}.`",
            "`連線至 ${this.label} 逾時。`"
        ],
        [
            "'Connection cancelled.'",
            "'已取消連線。'"
        ],
        [
            "'Not connected.'",
            "'尚未連線。'"
        ],
        [
            "exports.PROMPT_CANCELLED = 'Sign-in cancelled.';",
            "exports.PROMPT_CANCELLED = '已取消登入。';"
        ],
        [
            "`The Antigravity server on ${this.label} has no HTTP port to stop it through.`",
            "`${this.label} 上的 Antigravity 伺服器沒有可用來停止它的 HTTP 連接埠。`"
        ],
        [
            "`The Antigravity server on ${this.label} refused to stop (HTTP ${status}).`",
            "`${this.label} 上的 Antigravity 伺服器拒絕停止（HTTP ${status}）。`"
        ],
        [
            "`Could not confirm that the Antigravity server on ${this.label} stopped` +",
            "`無法確認 ${this.label} 上的 Antigravity 伺服器已停止` +"
        ],
        [
            "(rpcError ? ` (${this.redact((0, types_1.sanitizeRemoteText)(rpcError))}).` : '.')",
            "(rpcError ? `（${this.redact((0, types_1.sanitizeRemoteText)(rpcError))}）。` : '。')"
        ],
        [
            "why = 'it has no HTTP port';",
            "why = '它沒有 HTTP 連接埠';"
        ],
        [
            "why = 'an invalid answer';",
            "why = '回應無效';"
        ],
        [
            "`The Antigravity server on ${this.label} didn't give this window a sign-in token (${why}).`",
            "`${this.label} 上的 Antigravity 伺服器沒有提供此視窗的登入權杖（${why}）。`"
        ],
        [
            "`${this.label} did not start the setup within ${Math.round(firstLineMs / 1000)} s. ` +",
            "`${this.label} 未在 ${Math.round(firstLineMs / 1000)} 秒內開始設定。` +"
        ],
        [
            "'ssh (e.g. a ProxyCommand or ProxyJump login) or a command in ' +",
            "'可能是 ssh（例如 ProxyCommand 或 ProxyJump 登入）或 ' +"
        ],
        [
            "'your shell startup files (e.g. ~/.bashrc) may be waiting for input.'",
            "'shell 啟動檔（例如 ~/.bashrc）中的指令正在等待輸入。'"
        ],
        [
            "\"Couldn't answer ssh's prompt.\"",
            "'無法回應 ssh 的提示。'"
        ],
        [
            "`Could not run \"${sshBin}\". Install OpenSSH or set ANTIGRAVITY_SSH_BIN.`",
            "`無法執行「${sshBin}」。請安裝 OpenSSH 或設定 ANTIGRAVITY_SSH_BIN。`"
        ],
        [
            "`Could not run ssh: ${err.message}`",
            "`無法執行 ssh：${err.message}`"
        ],
        [
            "`ssh could not listen on its SOCKS port ${this.socksPort}.`",
            "`ssh 無法監聽其 SOCKS 連接埠 ${this.socksPort}。`"
        ],
        [
            "`${this.label} asked for an upload it can't need.`",
            "`${this.label} 要求了不必要的上傳。`"
        ],
        [
            "`${this.label} sent a line longer than ${MAX_LINE_CHARS} characters.`",
            "`${this.label} 傳送的單行超過 ${MAX_LINE_CHARS} 個字元。`"
        ],
        [
            "`Neither ${this.label} nor this computer could download the Antigravity server: ${errorMessage(err)}`",
            "`${this.label} 與這台電腦都無法下載 Antigravity 伺服器：${errorMessage(err)}`"
        ],
        [
            "`The Antigravity server on ${this.label} stopped.`",
            "`${this.label} 上的 Antigravity 伺服器已停止。`"
        ],
        [
            "`The connection to ${this.label} was lost: ${describeExit(code, signal, this.stderrTail)}`",
            "`與 ${this.label} 的連線已中斷：${describeExit(code, signal, this.stderrTail)}`"
        ],
        [
            "'The SSH server does not allow port forwarding (AllowTcpForwarding).'",
            "'SSH 伺服器不允許連接埠轉送（AllowTcpForwarding）。'"
        ],
        [
            "`The Antigravity server on ${this.label} did not respond through the SSH tunnel (${(0, types_1.sanitizeRemoteText)(lastErr, 200)}).`",
            "`${this.label} 上的 Antigravity 伺服器未透過 SSH 通道回應（${(0, types_1.sanitizeRemoteText)(lastErr, 200)}）。`"
        ],
        [
            "`${this.label} asked to open a sign-in at ${origin} that can't finish on that host, so it was not opened.`",
            "`${this.label} 要求開啟 ${origin} 的登入，但該登入無法在那台主機上完成，因此未開啟。`"
        ],
        [
            "`The sign-in request of the Antigravity server on ${this.label} doesn't match what this app expects, so it was not opened. ` +",
            "`${this.label} 上的 Antigravity 伺服器發出的登入要求與此應用程式的預期不符，因此未開啟。` +"
        ],
        [
            "'Update Antigravity, or restart the server on that host.'",
            "'請更新 Antigravity，或重新啟動那台主機上的伺服器。'"
        ],
        [
            "`Local port ${port} is in use, so the sign-in callback can't ` +",
            "`本機連接埠 ${port} 已被占用，登入回呼無法` +"
        ],
        [
            "`reach ${this.label}. Close the program using it and sign in again. ` +",
            "`抵達 ${this.label}。請關閉占用該連接埠的程式，然後重新登入。` +"
        ],
        [
            "'The connection was closed.'",
            "'連線已關閉。'"
        ],
        [
            "'Could not get a free loopback port.'",
            "'無法取得可用的回送連接埠。'"
        ],
        [
            "const how = signal ? `signal ${signal}` : `exit code ${code}`;",
            "const how = signal ? `訊號 ${signal}` : `結束代碼 ${code}`;"
        ],
        [
            "? `ssh exited (${how}): ${(0, types_1.sanitizeRemoteText)(lastLine, 300)}`",
            "? `ssh 已結束（${how}）：${(0, types_1.sanitizeRemoteText)(lastLine, 300)}`"
        ],
        [
            ": `ssh exited (${how}).`",
            ": `ssh 已結束（${how}）。`"
        ]
    ],
    "dist/remote/sshDestination.js": [
        [
            "'The user name before \"@\" is missing.'",
            "'缺少「@」前面的使用者名稱。'"
        ],
        [
            "'The user name must not start with \"-\".'",
            "'使用者名稱不得以「-」開頭。'"
        ],
        [
            "`\"${shown}\" isn't a valid user name.`",
            "`「${shown}」不是有效的使用者名稱。`"
        ],
        [
            "'The host name is missing.'",
            "'缺少主機名稱。'"
        ],
        [
            "'The host name must not start with \"-\".'",
            "'主機名稱不得以「-」開頭。'"
        ],
        [
            "`\"${host}\" isn't a valid host name.`",
            "`「${host}」不是有效的主機名稱。`"
        ],
        [
            "`Invalid port \"${port}\": use a number from 1 to 65535.`",
            "`連接埠「${port}」無效：請使用 1 到 65535 之間的數字。`"
        ],
        [
            "`\"${addr}\" isn't a valid IPv6 address. Write an IPv6 address with a port in brackets, for example [::1]:2222.`",
            "`「${addr}」不是有效的 IPv6 位址。帶連接埠的 IPv6 位址請用方括號括住，例如 [::1]:2222。`"
        ],
        [
            "`Missing \"]\" after the IPv6 address in \"${hostPort}\".`",
            "`「${hostPort}」中的 IPv6 位址後缺少「]」。`"
        ],
        [
            "`Invalid percent-encoding in the user name \"${s}\".`",
            "`使用者名稱「${s}」中的百分比編碼無效。`"
        ],
        [
            "'Write \"@\" inside the user name of an ssh:// URI as %40.'",
            "'ssh:// URI 的使用者名稱中若有「@」，請寫成 %40。'"
        ],
        [
            "'Write an IPv6 address in an ssh:// URI in brackets, for example ssh://[::1]:2222.'",
            "'ssh:// URI 中的 IPv6 位址請用方括號括住，例如 ssh://[::1]:2222。'"
        ],
        [
            "'Enter an SSH host, for example \"devbox\" or \"user@host:2222\".'",
            "'請輸入 SSH 主機，例如「devbox」或「user@host:2222」。'"
        ],
        [
            "`The SSH host is too long (at most ${MAX_DESTINATION_LENGTH} characters).`",
            "`SSH 主機過長（最多 ${MAX_DESTINATION_LENGTH} 個字元）。`"
        ],
        [
            "'The SSH host must not start with \"-\".'",
            "'SSH 主機不得以「-」開頭。'"
        ],
        [
            "'The SSH host must not contain spaces or control characters.'",
            "'SSH 主機不得包含空格或控制字元。'"
        ],
        [
            "`The SSH host must not contain ${describeChar(bad[0])}.`",
            "`SSH 主機不得包含 ${describeChar(bad[0])}。`"
        ]
    ],
    "dist/remote/sshConfigHosts.js": [
        [
            "`The SSH config file ${problem}`",
            "`SSH 設定檔${problem}`"
        ],
        [
            "`${shown} isn't a file.`",
            "`（${shown}）不是檔案。`"
        ],
        [
            "`${shown} can be changed by others: it must be yours or root's, and not group- or world-writable.`",
            "`（${shown}）可被他人修改：它必須屬於您或 root，且不得開放群組或所有人寫入。`"
        ],
        [
            "const NOT_CONFIG = \"isn't an SSH config file\";",
            "const NOT_CONFIG = '不是 SSH 設定檔';"
        ],
        [
            "const CHOOSE_CONFIG = 'Choose a file of ssh settings, such as ~/.ssh/config.';",
            "const CHOOSE_CONFIG = '請選擇 ssh 設定檔，例如 ~/.ssh/config。';"
        ],
        [
            "const UNREADABLE = \"is saved in a way ssh can't read\";",
            "const UNREADABLE = '的儲存格式 ssh 無法讀取';"
        ],
        [
            "const SAVE_AS_UTF8 = 'Save it as UTF-8 without a byte-order mark.';",
            "const SAVE_AS_UTF8 = '請另存為不含位元組順序標記（BOM）的 UTF-8。';"
        ],
        [
            "notConfig(\"it's a binary file\")",
            "notConfig('這是二進位檔案')"
        ],
        [
            "notConfig('it holds a key or certificate')",
            "notConfig('其中包含金鑰或憑證')"
        ],
        [
            "notConfig('it holds SSH public keys, like a .pub or authorized_keys file')",
            "notConfig('其中包含 SSH 公開金鑰，例如 .pub 或 authorized_keys 檔案')"
        ],
        [
            "notConfig('it lists SSH host keys, like known_hosts')",
            "notConfig('其中列出 SSH 主機金鑰，例如 known_hosts')"
        ],
        [
            "why: 'it starts with a byte-order mark',",
            "why: '它以位元組順序標記（BOM）開頭',"
        ],
        [
            "why: \"it's saved as UTF-16\",",
            "why: '它以 UTF-16 儲存',"
        ],
        [
            "return `${file} ${what}: ${why}. ${fix}`;",
            "return `${file} ${what}：${why}。${fix}`;"
        ],
        [
            "invalid('must be a path on one line.')",
            "invalid('必須是單行路徑。')"
        ],
        [
            "`must be an absolute path (got ${shown}).`",
            "`必須是絕對路徑（目前為 ${shown}）。`"
        ],
        [
            "`must be on one of this computer's drives (got ${shown}).`",
            "`必須位於這台電腦的磁碟機上（目前為 ${shown}）。`"
        ],
        [
            "`can't be on a network share (${shown}).`",
            "`不得位於網路共用資料夾（${shown}）。`"
        ],
        [
            "`${shown} doesn't exist or can't be read.`",
            "`（${shown}）不存在或無法讀取。`"
        ],
        [
            "`${shown} is now a link: choose the file again.`",
            "`（${shown}）現在是連結：請重新選擇檔案。`"
        ],
        [
            "`${shown} is over 4 MiB.`",
            "`（${shown}）超過 4 MiB。`"
        ]
    ],
    "dist/remote/sshBridge.js": [
        [
            "'The SSH config file must be a path of at most 4 KiB.'",
            "'SSH 設定檔路徑最長 4 KiB。'"
        ],
        [
            "'Enter an SSH host, for example \"devbox\" or \"user@host\".'",
            "'請輸入 SSH 主機，例如「devbox」或「user@host」。'"
        ]
    ],
    "dist/wsl.js": [
        [
            "`This folder belongs to the WSL distro \"${unc[1]}\", but this window is connected to \"${distro}\".`",
            "`此資料夾屬於 WSL 發行版「${unc[1]}」，但此視窗連線的是「${distro}」。`"
        ],
        [
            "'This folder is on the Windows filesystem. Accessing it from WSL (via /mnt) can be slow — for best performance keep projects inside the WSL filesystem.'",
            "'此資料夾位於 Windows 檔案系統。從 WSL（透過 /mnt）存取可能較慢；為了最佳效能，請將專案放在 WSL 檔案系統中。'"
        ],
        [
            "`This location cannot be opened in WSL: ${winPath}`",
            "`無法在 WSL 中開啟此位置：${winPath}`"
        ]
    ],
    "dist/computer/computerTray.js": [
        [
            "'An agent needs your confirmation'",
            "'有代理需要您的確認'"
        ],
        [
            "'An agent needs your permission'",
            "'有代理需要您的權限'"
        ]
    ],
    "dist/computer/desktopTrayController.js": [
        [
            "needs_confirmation: 'Needs confirmation',",
            "needs_confirmation: '需要確認',"
        ],
        [
            "needs_permission: 'Needs permission',",
            "needs_permission: '需要權限',"
        ],
        [
            "in_control: \"You're in control\",",
            "in_control: '由您控制中',"
        ],
        [
            "working: 'Working',",
            "working: '執行中',"
        ],
        [
            "{ label: 'Review in Hub',",
            "{ label: '在控制中心檢視',"
        ],
        [
            "label: r.status === 'needs_confirmation' ? 'Deny && Stop' : 'Stop',",
            "label: r.status === 'needs_confirmation' ? '拒絕並停止' : '停止',"
        ],
        [
            "label: 'Stop all desktop agents',",
            "label: '停止所有桌面代理',"
        ]
    ]
};

const MAIN_PROCESS_PATCH_TARGETS = Object.keys(MAIN_PROCESS_TEXT_TABLES);

const MAIN_PICK_START = '/* --- AG-TW MAIN-PICK START --- */';
const MAIN_PICK_END = '/* --- AG-TW MAIN-PICK END --- */';

function isValidJsExpr(expr) {
    try {
        new Function(`return (${expr});`);
        return true;
    } catch {
        return false;
    }
}

function tryBuildDynamicPickReplacement(needle, tc) {
    if (!needle || needle.startsWith('<') || needle.includes('<html') || needle.includes('</')) {
        return null;
    }
    const propRe = /^((?:title|message|detail|label|buttons|needs_confirmation|needs_permission|in_control|working)\s*:\s*[\s\S]+?),$/;
    const pmEn = propRe.exec(needle);
    const pmTc = propRe.exec(tc);
    if (pmEn && pmTc) {
        const oEn = `{ ${pmEn[1]} }`;
        const oTc = `{ ${pmTc[1]} }`;
        if (isValidJsExpr(oEn) && isValidJsExpr(oTc)) {
            return `...__agTwP(${oEn}, ${oTc}),`;
        }
    }
    const errRe = /^showErrorBox\((['"`][\s\S]+?['"`]),\s*([^)]+)\)$/;
    const emEn = errRe.exec(needle);
    const emTc = errRe.exec(tc);
    if (emEn && emTc && emEn[2] === emTc[2]) {
        if (isValidJsExpr(emEn[1]) && isValidJsExpr(emTc[1])) {
            return `showErrorBox(__agTwP(${emEn[1]}, ${emTc[1]}), ${emEn[2]})`;
        }
    }
    const first = needle[0];
    const last = needle[needle.length - 1];
    const looksLikeExpr = (first === "'" && last === "'")
        || (first === '"' && last === '"')
        || (first === '`' && last === '`')
        || (first === '[' && last === ']');
    if (looksLikeExpr && isValidJsExpr(needle) && isValidJsExpr(tc)) {
        return `__agTwP(${needle}, ${tc})`;
    }
    return null;
}

function patchMainProcessModule(relPath, content) {
    const pairs = MAIN_PROCESS_TEXT_TABLES[relPath];
    if (!pairs) return content;
    if (content.includes(MAIN_PICK_START)) return content;
    let out = content;
    let hitCount = 0;
    let usedDynamicHelper = false;
    const deferred = [];
    for (const [needle, tc] of pairs) {
        if (!out.includes(needle)) continue;
        const dynamicExpr = tryBuildDynamicPickReplacement(needle, tc);
        const replacement = dynamicExpr || tc;
        if (replacement !== needle) {
            if (dynamicExpr) {
                const token = `\uE000AGTW_PICK_${deferred.length}\uE001`;
                deferred.push([token, dynamicExpr]);
                out = out.split(needle).join(token);
                usedDynamicHelper = true;
            } else {
                out = out.split(needle).join(replacement);
            }
            hitCount++;
        }
    }
    for (const [token, expr] of deferred) {
        out = out.split(token).join(expr);
    }
    if (usedDynamicHelper) {
        const helperLine = `${MAIN_PICK_START}\nconst __agTwP=(e,t)=>(typeof globalThis!=='undefined'&&typeof globalThis.__agTwPick==='function'?globalThis.__agTwPick(e,t):t);\n${MAIN_PICK_END}\n`;
        const strictMatch = out.match(/^(['"]use strict['"];?\r?\n)/);
        if (strictMatch) {
            out = strictMatch[1] + helperLine + out.slice(strictMatch[1].length);
        } else {
            out = helperLine + out;
        }
    }
    if (hitCount > 0) {
        console.log(`[修改] 已向 ${relPath} 注入原生視窗／介面繁體中文化（${hitCount} 處）`);
    }
    return out;
}

module.exports = {
    patchPreloadJs,
    patchUtilsJs,
    patchMenuJs,
    patchTrayJs,
    patchLoadingOverlayJs,
    patchUpdaterJs,
    patchMainProcessModule,
    patchMainEntryJs,
    buildMainStateCenterCode,
    cleanMainEntryJsContent,
    MAIN_PROCESS_PATCH_TARGETS,
    isSafeLaunchArg,
    extractSafeLaunchArgsFromArgv
};
