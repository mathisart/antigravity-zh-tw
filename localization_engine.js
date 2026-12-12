'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const child_process = require('child_process');
const { readAsarLayout, patchAsarArchive, validateAsarCandidate } = require('./src/asar_patcher');
const {
    patchPreloadJs,
    patchUtilsJs,
    patchMenuJs,
    patchTrayJs,
    patchLoadingOverlayJs,
    patchUpdaterJs,
    patchMainProcessModule,
    patchMainEntryJs,
    MAIN_PROCESS_PATCH_TARGETS,
    extractSafeLaunchArgsFromArgv
} = require('./src/main_patches');

const MIN_SYNTAX_CHECK_NODE_MAJOR = 14;
const SIGNATURE_START = '/* --- ANTIGRAVITY ZH-TW LOCALIZATION START --- */';
const SIGNATURE_END = '/* --- ANTIGRAVITY ZH-TW LOCALIZATION END --- */';

function compareNodeVersions(a, b) {
    const pa = String(a || '').replace(/^v/, '').split('.').map(n => parseInt(n, 10) || 0);
    const pb = String(b || '').replace(/^v/, '').split('.').map(n => parseInt(n, 10) || 0);
    for (let i = 0; i < 3; i++) {
        if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
    }
    return 0;
}

function resolveCheckNode() {
    const currMajor = parseInt(String(process.versions.node || '0').split('.')[0], 10) || 0;
    if (currMajor >= MIN_SYNTAX_CHECK_NODE_MAJOR) return process.execPath;
    const candidates = new Set();
    const binName = process.platform === 'win32' ? 'node.exe' : 'node';
    for (const dir of (process.env.PATH || '').split(path.delimiter)) {
        if (dir) candidates.add(path.join(dir, binName));
    }
    let bestPath = null;
    let bestVer = '';
    for (const candidate of candidates) {
        try {
            if (!fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) continue;
            const ver = child_process.execFileSync(candidate, ['-v'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
            const major = parseInt(ver.replace(/^v/, '').split('.')[0], 10) || 0;
            if (major >= MIN_SYNTAX_CHECK_NODE_MAJOR && (!bestPath || compareNodeVersions(ver, bestVer) > 0)) {
                bestPath = candidate;
                bestVer = ver;
            }
        } catch (_e) {}
    }
    return bestPath;
}

function resolveSudoUserInfo() {
    const sudoUser = process.env.SUDO_USER;
    if (!sudoUser || sudoUser === 'root') return null;
    let uid = /^\d+$/.test(String(process.env.SUDO_UID || '')) ? Number(process.env.SUDO_UID) : null;
    let gid = /^\d+$/.test(String(process.env.SUDO_GID || '')) ? Number(process.env.SUDO_GID) : null;
    let home = '';
    try {
        if (process.platform === 'darwin') {
            const out = child_process.execFileSync('dscl', ['.', '-read', `/Users/${sudoUser}`, 'NFSHomeDirectory'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
            const m = out.match(/NFSHomeDirectory:\s*(\S+)/);
            if (m) home = m[1];
        } else if (process.platform === 'linux') {
            const out = child_process.execFileSync('getent', ['passwd', sudoUser], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
            const parts = out.split(':');
            if (parts.length >= 6) {
                if (uid === null && /^\d+$/.test(parts[2])) uid = Number(parts[2]);
                if (gid === null && /^\d+$/.test(parts[3])) gid = Number(parts[3]);
                home = parts[5];
            }
        }
    } catch (_e) {}
    if (!home) {
        const fallback = process.platform === 'darwin' ? `/Users/${sudoUser}` : `/home/${sudoUser}`;
        if (fs.existsSync(fallback)) home = fallback;
    }
    return { user: sudoUser, uid, gid, home };
}

function resolveRealHome() {
    const sudoInfo = resolveSudoUserInfo();
    if (sudoInfo && sudoInfo.home) return sudoInfo.home;
    return os.homedir();
}

function resolveLinuxConfigBaseDir() {
    const sudoInfo = resolveSudoUserInfo();
    const xdg = process.env.XDG_CONFIG_HOME;
    if (xdg && (!sudoInfo || !sudoInfo.home || xdg.startsWith(sudoInfo.home))) {
        return xdg;
    }
    return path.join(resolveRealHome(), '.config');
}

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

function getOptionValue(name, defaultValue) {
    const args = process.argv.slice(2);
    for (let i = 0; i < args.length; i++) {
        if (args[i] === name) {
            if (i + 1 >= args.length || !args[i + 1] || args[i + 1].startsWith('--')) return defaultValue;
            return args[i + 1];
        }
        if (args[i].startsWith(`${name}=`)) {
            const val = args[i].slice(name.length + 1);
            return val || defaultValue;
        }
    }
    return defaultValue;
}

const rawBrandTitleArg = getOptionValue('--brand-title', 'english');
let BRAND_TITLE_MODE = BRAND_TITLE_ALIASES[String(rawBrandTitleArg).toLowerCase()];
if (!BRAND_TITLE_MODE) {
    console.warn(`[警告] 無法識別 --brand-title="${rawBrandTitleArg}"，已改用預設值 english（支援 english / hidden / translated）。`);
    BRAND_TITLE_MODE = 'english';
}

let wasAppRunning = false;

function normalizeText(text) {
    if (!text) return '';
    return text
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/[\u2018\u2019]/g, "'")
        .replace(/[\u201C\u201D]/g, '"');
}

function loadRawDictionary() {
    const totalMap = {};
    const dictsDir = path.join(__dirname, 'dicts');
    if (!fs.existsSync(dictsDir)) {
        console.warn(`[警告] 找不到詞典目錄: ${dictsDir}`);
        return totalMap;
    }
    const files = fs.readdirSync(dictsDir).filter(file => file.endsWith('.json')).sort();
    for (const file of files) {
        try {
            const data = JSON.parse(fs.readFileSync(path.join(dictsDir, file), 'utf8'));
            for (const [k, v] of Object.entries(data)) {
                const normK = normalizeText(k);
                if (normK) totalMap[normK] = v;
            }
        } catch (e) {
            console.warn(`[警告] 無法讀取詞典檔 ${file}: ${e.message}`);
        }
    }
    return totalMap;
}

function loadDictionary({ brandTitle = BRAND_TITLE_MODE } = {}) {
    const totalMap = loadRawDictionary();
    if (brandTitle === 'english') {
        delete totalMap['Antigravity'];
    } else if (brandTitle === 'hidden') {
        totalMap['Antigravity'] = '';
    }
    return totalMap;
}

function generateJs(options = {}) {
    const brandTitle = options.brandTitle !== undefined ? options.brandTitle : BRAND_TITLE_MODE;
    const initLocale = options.locale === 'en' ? 'en' : 'zh-TW';
    const fullTw = loadRawDictionary();
    const packVersion = readPackVersion() || '0.0.0';
    const runtimeTemplate = fs.readFileSync(path.join(__dirname, 'src', 'preload_runtime.js'), 'utf8');
    const jsSource = `${SIGNATURE_START}\n${runtimeTemplate}\n${SIGNATURE_END}`;
    return jsSource
        .replace('__INIT_LOCALE_PLACEHOLDER__', () => JSON.stringify(initLocale))
        .replace('__INIT_BRAND_TITLE_PLACEHOLDER__', () => JSON.stringify(brandTitle))
        .replace('__PACK_VERSION_PLACEHOLDER__', () => JSON.stringify(packVersion))
        .replace('DICT_TW_PLACEHOLDER', () => JSON.stringify(fullTw));
}

function resolveLinuxAppRoot(installDir) {
    if (!installDir) return '';
    const resolved = path.resolve(installDir);
    if (path.basename(resolved).toLowerCase() === 'resources' && fs.existsSync(path.join(resolved, 'app.asar'))) {
        return path.dirname(resolved);
    }
    return resolved;
}

function findLinuxExecutable(installDir) {
    const root = resolveLinuxAppRoot(installDir);
    if (!root) return null;
    for (const name of ['antigravity', 'Antigravity']) {
        const candidate = path.join(root, name);
        try {
            if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
        } catch (_e) {}
    }
    return null;
}

function extractLinuxDirsFromWrapper(scriptPath) {
    const dirs = [];
    try {
        const stat = fs.statSync(scriptPath);
        if (!stat.isFile() || stat.size > 16384) return dirs;
        const buf = fs.readFileSync(scriptPath);
        if (buf.includes(0)) return dirs;
        const text = buf.toString('utf8');
        const matches = text.match(/\/[^\s"'`<>|;&]+/g) || [];
        for (const p of matches) {
            if (!/antigravity/i.test(p)) continue;
            dirs.push(p, path.dirname(p));
        }
    } catch (_e) {}
    return dirs;
}

function extractLinuxDirsFromDesktopFile(desktopPath) {
    const dirs = [];
    try {
        if (!fs.existsSync(desktopPath)) return dirs;
        const text = fs.readFileSync(desktopPath, 'utf8');
        for (const line of text.split(/\r?\n/)) {
            const m = line.match(/^\s*Exec\s*=\s*(.+)$/);
            if (!m) continue;
            let execVal = m[1].trim();
            let bin = '';
            if (execVal.startsWith('"')) {
                const end = execVal.indexOf('"', 1);
                bin = end > 1 ? execVal.slice(1, end) : execVal.slice(1);
            } else {
                bin = execVal.split(/\s+/)[0];
            }
            if (!bin || !path.isAbsolute(bin)) continue;
            let resolved = bin;
            try { resolved = fs.realpathSync(bin); } catch (_e) {}
            dirs.push(path.dirname(resolved), path.dirname(path.dirname(resolved)));
            dirs.push(...extractLinuxDirsFromWrapper(resolved));
        }
    } catch (_e) {}
    return dirs;
}

function findLinuxLauncher(installDir) {
    const root = resolveLinuxAppRoot(installDir);
    const exe = findLinuxExecutable(root);
    if (!root || !exe) return null;
    let realRoot = root;
    let realExe = exe;
    try { realRoot = fs.realpathSync(root); } catch (_e) {}
    try { realExe = fs.realpathSync(exe); } catch (_e) {}
    for (const candidate of ['/usr/bin/antigravity', '/usr/local/bin/antigravity', path.join(resolveRealHome(), '.local', 'bin', 'antigravity')]) {
        try {
            if (!fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) continue;
            const resolved = fs.realpathSync(candidate);
            if (resolved === realExe) return candidate;
            const refs = extractLinuxDirsFromWrapper(resolved);
            if (refs.some(r => r === root || r === realRoot || r === exe || r === realExe)) {
                return candidate;
            }
        } catch (_e) {}
    }
    return exe;
}

function getAncestorPids() {
    const ancestors = new Set([process.pid]);
    if (process.platform !== 'linux') return ancestors;
    let cur = process.ppid;
    for (let i = 0; i < 16 && cur > 1; i++) {
        ancestors.add(cur);
        try {
            const stat = fs.readFileSync(`/proc/${cur}/stat`, 'utf8');
            const rparen = stat.lastIndexOf(')');
            if (rparen === -1) break;
            const ppid = Number(stat.slice(rparen + 2).split(' ')[1]);
            if (!Number.isInteger(ppid) || ppid <= 1 || ancestors.has(ppid)) break;
            cur = ppid;
        } catch (_e) {
            break;
        }
    }
    return ancestors;
}

function findLinuxAppPids(installDir, procDir = '/proc') {
    const appExe = findLinuxExecutable(installDir);
    if (!appExe) return [];
    let realExe = appExe;
    try { realExe = fs.realpathSync(appExe); } catch (_e) {}
    const targets = new Set([path.resolve(appExe), path.resolve(realExe)]);
    const excluded = getAncestorPids();
    const pids = [];
    let entries;
    try { entries = fs.readdirSync(procDir); } catch (_e) { return []; }
    for (const entry of entries) {
        if (!/^\d+$/.test(entry)) continue;
        const pid = Number(entry);
        if (excluded.has(pid)) continue;
        try {
            const exeLink = fs.readlinkSync(path.join(procDir, entry, 'exe')).replace(/ \(deleted\)$/, '');
            if (targets.has(path.resolve(exeLink))) pids.push(pid);
        } catch (_e) {}
    }
    return pids;
}

function checkIfAppIsRunning(installDir) {
    try {
        if (process.platform === 'win32') {
            const stdout = child_process.execSync('tasklist /fi "imagename eq Antigravity.exe" /nh', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
            return stdout.toLowerCase().includes('antigravity.exe');
        } else if (process.platform === 'darwin') {
            const stdout = child_process.execSync('pgrep -x Antigravity || pgrep -f "/Antigravity\\.app/Contents/MacOS/Antigravity"', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
            return stdout.trim().length > 0;
        } else if (process.platform === 'linux') {
            return findLinuxAppPids(installDir).length > 0;
        }
    } catch (_e) {}
    return false;
}

function sleepSync(ms) {
    try {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
    } catch (_e) {
        const start = Date.now();
        while (Date.now() - start < ms) {}
    }
}

function closeAntigravityProcesses(installDir) {
    console.log('[1] 偵測到 Antigravity 正在執行，正在關閉以解除檔案鎖定...');
    try {
        if (process.platform === 'win32') {
            child_process.execSync('taskkill /im Antigravity.exe >nul 2>nul');
        } else if (process.platform === 'linux') {
            for (const pid of findLinuxAppPids(installDir)) {
                try { process.kill(pid, 'SIGTERM'); } catch (_e) {}
            }
        } else {
            child_process.execSync('killall -TERM Antigravity >/dev/null 2>&1; pkill -TERM -x Antigravity >/dev/null 2>&1');
        }
    } catch (_e) {}

    const waitStart = Date.now();
    while (Date.now() - waitStart < 2500) {
        sleepSync(250);
        if (!checkIfAppIsRunning(installDir)) break;
    }

    try {
        if (process.platform === 'win32') {
            child_process.execSync('taskkill /f /im Antigravity.exe /t >nul 2>nul');
        } else if (process.platform === 'linux') {
            for (const pid of findLinuxAppPids(installDir)) {
                try { process.kill(pid, 'SIGKILL'); } catch (_e) {}
            }
        } else {
            child_process.execSync('killall Antigravity >/dev/null 2>&1; killall "Antigravity Helper" >/dev/null 2>&1; pkill -x Antigravity >/dev/null 2>&1; pkill -f "/Antigravity\\.app/Contents/MacOS/Antigravity" >/dev/null 2>&1');
        }
    } catch (_e) {}
    sleepSync(1200);
}

function detectInstallationDir(manualDir) {
    if (manualDir) {
        if (fs.existsSync(manualDir)) {
            let resolved = path.resolve(manualDir);
            if (fs.statSync(resolved).isFile() && /app\.asar$/i.test(resolved)) {
                resolved = path.dirname(resolved);
            }
            return resolved;
        }
        console.error(`[錯誤] 手動指定的路徑不存在: ${manualDir}`);
        process.exit(1);
    }

    const candidates = [];
    const seenCandidates = new Set();
    const addCandidate = (candidate) => {
        if (!candidate) return;
        const normalized = path.resolve(candidate);
        const key = process.platform === 'win32' ? normalized.toLowerCase() : normalized;
        if (!seenCandidates.has(key)) {
            candidates.push(normalized);
            seenCandidates.add(key);
        }
    };
    const hasAntigravityResources = (candidate) => (
        fs.existsSync(path.join(candidate, 'resources', 'app.asar')) ||
        fs.existsSync(path.join(candidate, 'app.asar')) ||
        fs.existsSync(path.join(candidate, 'Contents', 'Resources', 'app.asar'))
    );

    if (process.platform === 'win32') {
        addCandidate(process.env.ANTIGRAVITY_INSTALL_DIR);
        addCandidate(process.env.ANTIGRAVITY_HOME);

        const registryRoots = [
            'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
            'HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
            'HKLM\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall'
        ];
        for (const root of registryRoots) {
            try {
                const output = child_process.execFileSync('cmd', ['/d', '/u', '/c', `reg query "${root}" /s /f Antigravity /d`], { encoding: 'utf16le', stdio: 'pipe' });
                for (const line of output.split(/\r?\n/)) {
                    const match = line.match(/^\s*(InstallLocation|DisplayIcon)\s+REG_\w+\s+(.+)$/i);
                    if (!match) continue;
                    let value = match[2].trim().replace(/,-?\d+$/, '').trim().replace(/^"|"$/g, '');
                    if (/Antigravity\.exe$/i.test(value)) value = path.dirname(value);
                    addCandidate(value);
                }
            } catch (_e) {}
        }

        for (const drive of ['C', 'D', 'E', 'F']) {
            addCandidate(`${drive}:\\Programs\\Antigravity`);
            addCandidate(`${drive}:\\Antigravity`);
        }
        addCandidate('C:\\Program Files\\Antigravity');
        if (process.env.LOCALAPPDATA) {
            addCandidate(path.join(process.env.LOCALAPPDATA, 'Programs', 'antigravity'));
        }
    } else if (process.platform === 'darwin') {
        addCandidate(process.env.ANTIGRAVITY_INSTALL_DIR);
        addCandidate(process.env.ANTIGRAVITY_HOME);
        addCandidate('/Applications/Antigravity.app');
        if (process.env.HOME) addCandidate(path.join(process.env.HOME, 'Applications', 'Antigravity.app'));
        if (process.env.SUDO_USER && process.env.SUDO_USER !== 'root') {
            addCandidate(path.join('/Users', process.env.SUDO_USER, 'Applications', 'Antigravity.app'));
        }
    } else if (process.platform === 'linux') {
        addCandidate(process.env.ANTIGRAVITY_INSTALL_DIR);
        addCandidate(process.env.ANTIGRAVITY_HOME);
        const realHome = resolveRealHome();
        const binDirs = new Set(['/usr/local/bin', '/usr/bin', path.join(realHome, '.local', 'bin'), ...(process.env.PATH || '').split(':').filter(Boolean)]);
        for (const binDir of binDirs) {
            for (const binName of ['antigravity', 'Antigravity']) {
                const binPath = path.join(binDir, binName);
                try {
                    if (!fs.existsSync(binPath) || !fs.statSync(binPath).isFile()) continue;
                    const real = fs.realpathSync(binPath);
                    addCandidate(path.dirname(real));
                    addCandidate(path.dirname(path.dirname(real)));
                    for (const d of extractLinuxDirsFromWrapper(real)) addCandidate(d);
                } catch (_e) {}
            }
        }
        for (const desktopPath of ['/usr/share/applications/antigravity.desktop', '/usr/local/share/applications/antigravity.desktop', path.join(realHome, '.local', 'share', 'applications', 'antigravity.desktop')]) {
            for (const d of extractLinuxDirsFromDesktopFile(desktopPath)) addCandidate(d);
        }
        for (const linuxCandidate of ['/opt/antigravity', '/opt/Antigravity', '/usr/share/antigravity', '/usr/share/Antigravity', '/usr/lib/antigravity', '/usr/lib/Antigravity', '/usr/local/lib/antigravity', '/usr/local/share/antigravity', path.join(realHome, '.local', 'share', 'antigravity'), path.join(realHome, '.local', 'share', 'Antigravity'), path.join(realHome, '.local', 'opt', 'antigravity'), path.join(realHome, 'Applications', 'Antigravity'), path.join(realHome, 'antigravity')]) {
            addCandidate(linuxCandidate);
        }
    }

    for (const p of candidates) {
        if (fs.existsSync(p) && hasAntigravityResources(p)) {
            console.log(`[偵測] 已找到 Antigravity 安裝目錄: ${p}`);
            return path.resolve(p);
        }
    }

    console.error('[錯誤] 找不到 Antigravity 安裝目錄，請使用 --install-dir 手動指定安裝路徑！');
    process.exit(1);
}

function spawnCommandSync(cmd, args) {
    const res = child_process.spawnSync(cmd, args, { encoding: 'utf8', stdio: 'pipe', env: { ...process.env } });
    if (res.error) return { success: false, stdout: res.stdout || '', stderr: res.error.message };
    return { success: res.status === 0, stdout: res.stdout || '', stderr: res.stderr || '' };
}

function cleanElectronCache() {
    let baseAppSupportDir = '';
    if (process.platform === 'darwin') {
        baseAppSupportDir = path.join(resolveRealHome(), 'Library', 'Application Support');
    } else if (process.platform === 'win32') {
        baseAppSupportDir = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    } else {
        baseAppSupportDir = resolveLinuxConfigBaseDir();
    }

    const cacheDirNames = new Set(['Cache', 'Code Cache', 'GPUCache', 'DawnWebGPUCache', 'DawnGraphiteCache']);
    const maxWalkDepth = 4;
    let cleanedCount = 0;

    function walkCacheDirs(dir, depth) {
        if (depth > maxWalkDepth || !fs.existsSync(dir)) return;
        let entries;
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_e) { return; }
        for (const entry of entries) {
            if (!entry.isDirectory()) continue;
            const fullPath = path.join(dir, entry.name);
            if (cacheDirNames.has(entry.name)) {
                try { fs.rmSync(fullPath, { recursive: true, force: true }); cleanedCount++; } catch (_e) {}
            } else if (depth < maxWalkDepth && (entry.name === 'Partitions' || entry.name.startsWith('hub-browser-') || entry.name === 'Service Worker' || entry.name === 'CacheStorage')) {
                walkCacheDirs(fullPath, depth + 1);
            }
        }
    }

    const appDirNames = process.platform === 'linux' ? ['Antigravity', 'Antigravity IDE', 'antigravity'] : ['Antigravity', 'Antigravity IDE'];
    for (const appDirName of appDirNames) walkCacheDirs(path.join(baseAppSupportDir, appDirName), 0);
    if (cleanedCount > 0) {
        console.log(`[快取] 已自動清理 ${cleanedCount} 個應用程式快取目錄，避免新舊版本位元組碼衝突。`);
    }
}

function resolveMacAppBundle(dir) {
    const clean = String(dir || '').replace(/[\\/]+$/, '');
    if (!clean) return null;
    let current = path.resolve(clean);
    for (let i = 0; i < 10; i++) {
        if (current.endsWith('.app') || fs.existsSync(path.join(current, 'Contents', 'MacOS'))) return current;
        const parent = path.dirname(current);
        if (parent === current) break;
        current = parent;
    }
    return null;
}

function isValidMacAppBundle(bundlePath) {
    if (!bundlePath || !fs.existsSync(bundlePath)) return false;
    return fs.existsSync(path.join(bundlePath, 'Contents', 'MacOS')) || fs.existsSync(path.join(bundlePath, 'Contents', 'Info.plist'));
}

function resignAppOnMac(anyPath) {
    if (process.platform !== 'darwin') return true;
    const targetApp = resolveMacAppBundle(anyPath);
    if (!isValidMacAppBundle(targetApp)) return true;

    const plistPath = path.join(targetApp, 'Contents', 'Info.plist');
    const macAsarPath = path.join(targetApp, 'Contents', 'Resources', 'app.asar');
    if (fs.existsSync(plistPath) && fs.existsSync(macAsarPath)) {
        try {
            const plistContent = fs.readFileSync(plistPath, 'utf8');
            if (plistContent.includes('ElectronAsarIntegrity')) {
                const asarBuf = fs.readFileSync(macAsarPath);
                if (asarBuf.length < 16) throw new Error('app.asar 長度不足 16 位元組');
                const headerStrSize = asarBuf.readUInt32LE(12);
                if (16 + headerStrSize > asarBuf.length) throw new Error('app.asar 標頭長度越界');
                const headerHash = crypto.createHash('sha256').update(asarBuf.subarray(16, 16 + headerStrSize)).digest('hex');
                const integrityRegex = /(<key>ElectronAsarIntegrity<\/key>[\s\S]*?<key>Resources\/app\.asar<\/key>\s*<dict>(?:(?!<\/dict>)[\s\S])*?<key>hash<\/key>\s*<string>)[a-fA-F0-9]{64}(<\/string>)/;
                if (!integrityRegex.test(plistContent)) {
                    console.error('[錯誤] 無法辨識有效的 ElectronAsarIntegrity 格式，已中止簽章。');
                    return false;
                }
                const updatedPlist = plistContent.replace(integrityRegex, `$1${headerHash}$2`);
                if (updatedPlist !== plistContent) {
                    fs.writeFileSync(plistPath, updatedPlist, 'utf8');
                    console.log('[簽章] 已更新 macOS Info.plist 的 ElectronAsarIntegrity 校驗值。');
                }
            }
        } catch (e) {
            console.error(`[錯誤] 更新 macOS Info.plist 校驗值失敗: ${e.message}`);
            return false;
        }
    }

    spawnCommandSync('xattr', ['-cr', targetApp]);
    console.log(`[簽章] 正在對 macOS 應用程式套件執行本機 ad-hoc 重新簽章: ${targetApp} ...`);
    const signRes = spawnCommandSync('codesign', ['--force', '--deep', '--sign', '-', targetApp]);
    if (signRes.success) {
        console.log('[簽章] 重新簽章成功！');
        return true;
    }
    console.error(`[錯誤] 重新簽章失敗，已中止操作。\n${signRes.stderr}\n${signRes.stdout}`);
    return false;
}

function collectLinuxForwardEnvVars(keys) {
    const pairs = [];
    for (const k of keys) {
        if (process.env[k]) pairs.push(`${k}=${process.env[k]}`);
    }
    return pairs;
}

const LINUX_GUI_PROXY_ENV_KEYS = [
    'DISPLAY', 'WAYLAND_DISPLAY', 'XAUTHORITY', 'XDG_RUNTIME_DIR',
    'DBUS_SESSION_BUS_ADDRESS', 'XDG_CONFIG_HOME',
    'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy'
];

function ensureWritePermission(targetDir) {
    if (process.platform === 'win32') {
        const probeFile = path.join(targetDir, `.ag-write-check-${process.pid}.tmp`);
        try {
            fs.writeFileSync(probeFile, '');
            fs.unlinkSync(probeFile);
            return true;
        } catch (err) {
            if (err && (err.code === 'EPERM' || err.code === 'EACCES')) {
                console.error('[權限] 目前使用者對目標目錄缺少寫入權限，請以系統管理員身分執行安裝工具。');
                return false;
            }
            return true;
        }
    }
    if (process.platform !== 'darwin' && process.platform !== 'linux') return true;
    try {
        fs.accessSync(targetDir, fs.constants.W_OK);
        return true;
    } catch (err) {
        const isPermissionError = err && (err.code === 'EPERM' || err.code === 'EACCES');
        const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;
        if (process.platform === 'darwin' && isPermissionError && isRoot) {
            console.error('[權限] macOS 阻擋寫入應用程式目錄，請於「系統設定 -> 隱私權與安全性 -> App 管理」授權目前使用的終端機，完全結束後重開再試。');
            return false;
        }
        if (process.getuid && process.getuid() !== 0) {
            if (process.platform === 'linux' && !(process.stdin && process.stdin.isTTY)) return false;
            console.log('[權限] 偵測到目標目錄缺少寫入權限，正在嘗試請求管理員權限 (sudo) 重新執行...');
            const args = process.argv.slice(1);
            const hasBrandArg = args.some(a => a === '--brand-title' || a.startsWith('--brand-title='));
            const forwardArgs = hasBrandArg ? args : [...args, '--brand-title', BRAND_TITLE_MODE];
            const sudoArgs = [];
            if (process.platform === 'linux') {
                const preservedVars = collectLinuxForwardEnvVars(['PATH', ...LINUX_GUI_PROXY_ENV_KEYS]);
                if (preservedVars.length > 0) sudoArgs.push('env', ...preservedVars);
            }
            sudoArgs.push(process.execPath, ...forwardArgs);
            const res = child_process.spawnSync('sudo', sudoArgs, { stdio: 'inherit' });
            if (res.error) return false;
            if (res.status === 0) process.exit(0);
            console.error('\n[錯誤] 管理員提權執行失敗或已取消密碼輸入。');
            process.exit(res.status || 1);
        }
        return false;
    }
}

function replaceFileWithRetry(srcPath, destPath, allowKill = false) {
    let lastErr;
    for (let attempt = 0; attempt < 10; attempt++) {
        try {
            fs.renameSync(srcPath, destPath);
            return;
        } catch (err) {
            lastErr = err;
            if (err.code === 'EPERM' || err.code === 'EBUSY' || err.code === 'EACCES') {
                if (allowKill && attempt === 2 && process.platform === 'win32') {
                    try { child_process.execSync('taskkill /f /im Antigravity.exe /t >nul 2>nul'); } catch (_e) {}
                }
                sleepSync(400);
                continue;
            }
            throw err;
        }
    }
    throw new Error(`檔案取代失敗 (${srcPath} -> ${destPath}): ${lastErr ? lastErr.message : 'unknown'}`);
}

function hasAnyKnownLocalizationSignature(buf) {
    return buf.indexOf(Buffer.from(SIGNATURE_START, 'utf8')) !== -1
        || buf.indexOf(Buffer.from('/* --- ANTIGRAVITY CHINESE LOCALIZATION START --- */', 'utf8')) !== -1
        || buf.indexOf(Buffer.from('/* --- ANTIGRAVITY ZH-HANT-TW LOCALIZATION START --- */', 'utf8')) !== -1;
}

function buildModifierMap(options = {}) {
    const translationJs = generateJs(options);
    const repoRoot = options.repoRoot || __dirname;
    const nodePath = options.nodePath || process.execPath;
    const enableWinAutoHeal = options.enableWinAutoHeal !== undefined ? options.enableWinAutoHeal : (process.platform === 'win32');

    return new Map([
        ['dist/preload.js', content => patchPreloadJs(content, translationJs, SIGNATURE_START, SIGNATURE_END)],
        ['dist/utils.js', content => patchUtilsJs(content, SIGNATURE_START, SIGNATURE_END)],
        ['dist/menu.js', content => patchMenuJs(content)],
        ['dist/tray.js', content => patchTrayJs(content)],
        ['dist/loadingOverlay.js', content => patchLoadingOverlayJs(content)],
        ['dist/updater.js', content => patchUpdaterJs(content, enableWinAutoHeal ? { repoRoot, nodePath } : null)],
        ...MAIN_PROCESS_PATCH_TARGETS.map(relPath => [
            relPath,
            content => {
                const textPatched = patchMainProcessModule(relPath, content);
                if (relPath === 'dist/main.js') {
                    return patchMainEntryJs(textPatched, {
                        defaultBrandTitle: options.brandTitle !== undefined ? options.brandTitle : BRAND_TITLE_MODE,
                        packVersion: readPackVersion() || '0.0.0',
                        repoRoot,
                        nodePath
                    });
                }
                return textPatched;
            }
        ])
    ]);
}

function installLocalization(resourcesDir, noKill = false) {
    const asarPath = path.join(resourcesDir, 'app.asar');
    const bakPath = path.join(resourcesDir, 'app.asar.bak');

    if (!fs.existsSync(asarPath)) {
        console.error(`[錯誤] 在資源目錄中找不到 app.asar: ${resourcesDir}`);
        return false;
    }

    let buildDir;
    let retainRecoveryFiles = false;
    try {
        const originalLive = fs.readFileSync(asarPath);
        const isAlreadyLocalized = hasAnyKnownLocalizationSignature(originalLive);

        if (isAlreadyLocalized && !fs.existsSync(bakPath)) {
            console.error('[錯誤] 偵測到目前 app.asar 已套用中文化，但官方備份檔 app.asar.bak 遺失！為避免覆蓋官方備份，已中止操作，請先重新安裝官方版 Antigravity。');
            return false;
        }

        const refreshBackup = !isAlreadyLocalized;
        const sourcePath = isAlreadyLocalized ? bakPath : asarPath;

        buildDir = fs.mkdtempSync(path.join(resourcesDir, '.antigravity-zh-tw-'));
        const sourceArchive = path.join(buildDir, 'source.asar');
        fs.copyFileSync(sourcePath, sourceArchive);
        const rollbackArchive = path.join(buildDir, 'previous.asar');
        fs.writeFileSync(rollbackArchive, originalLive);
        const candidatePath = path.join(buildDir, 'candidate.asar');

        const modifierMap = buildModifierMap();
        console.log('[打包] 正在使用原生零相依引擎建置並驗證繁體中文化候選封裝...');
        const modifiedFiles = patchAsarArchive(sourceArchive, candidatePath, modifierMap);

        if (!modifiedFiles.has('dist/preload.js')) {
            console.error('[錯誤] 未能在 app.asar 中找到 dist/preload.js');
            return false;
        }

        validateAsarCandidate(sourceArchive, candidatePath, SIGNATURE_START);
        const checkNode = resolveCheckNode();
        if (!checkNode) {
            console.warn(`[警告] 目前 Node.js (${process.versions.node}) 版本過舊，已略過候選檔語法檢查。`);
        }
        for (const [relPath, buf] of modifiedFiles.entries()) {
            const checkFile = path.join(buildDir, relPath.replace(/[\\/]/g, '__'));
            fs.writeFileSync(checkFile, buf);
            if (!checkNode) continue;
            try {
                child_process.execFileSync(checkNode, ['--check', checkFile], { stdio: 'pipe' });
            } catch (syntaxErr) {
                const detail = syntaxErr.stderr ? String(syntaxErr.stderr).trim() : syntaxErr.message;
                throw new Error(`語法驗證失敗 (${relPath}): ${detail}`);
            }
        }

        if (!fs.readFileSync(asarPath).equals(originalLive)) {
            throw new Error('套用期間偵測到 Antigravity 檔案已被外部更新，請待更新完成後重試。');
        }

        const macBundleForPlist = process.platform === 'darwin' ? resolveMacAppBundle(resourcesDir) : null;
        const plistPath = macBundleForPlist ? path.join(macBundleForPlist, 'Contents', 'Info.plist') : null;
        const plistBackup = plistPath && fs.existsSync(plistPath) ? fs.readFileSync(plistPath) : null;

        replaceFileWithRetry(candidatePath, asarPath, !noKill);
        try {
            if (refreshBackup) replaceFileWithRetry(sourceArchive, bakPath, !noKill);
        } catch (error) {
            try {
                replaceFileWithRetry(rollbackArchive, asarPath, !noKill);
            } catch (rollbackError) {
                retainRecoveryFiles = true;
                throw new Error(`備份升級與復原皆失敗，原始檔保留於 ${rollbackArchive}: ${rollbackError.message}`);
            }
            throw error;
        }

        if (!(noKill && wasAppRunning)) cleanElectronCache();
        if (buildDir) {
            try { fs.rmSync(buildDir, { recursive: true, force: true }); } catch (_e) {}
            buildDir = null;
        }
        if (!resignAppOnMac(resourcesDir)) {
            try {
                fs.writeFileSync(asarPath, originalLive);
                if (plistBackup && plistPath) fs.writeFileSync(plistPath, plistBackup);
                if (refreshBackup && fs.existsSync(bakPath)) fs.unlinkSync(bakPath);
            } catch (rollbackError) {
                throw new Error(`macOS 簽章失敗且復原失敗: ${rollbackError.message}`);
            }
            return false;
        }
        console.log('[√] Antigravity 臺灣繁體中文化部署完成！');
        return true;
    } catch (error) {
        console.error(`[錯誤] 繁體中文化未完成，原版檔案未被覆寫: ${error.message}`);
        return false;
    } finally {
        if (buildDir && !retainRecoveryFiles) {
            try { fs.rmSync(buildDir, { recursive: true, force: true }); } catch (_e) {}
        }
    }
}

function restoreOriginal(resourcesDir, noKill = false) {
    const asarPath = path.join(resourcesDir, 'app.asar');
    const bakPath = path.join(resourcesDir, 'app.asar.bak');

    if (!fs.existsSync(bakPath)) {
        console.log('[!] 找不到官方備份檔 app.asar.bak，可能尚未安裝繁體中文化或備份已被移除。');
        return false;
    }

    console.log('[還原] 正在使用官方備份檔恢復原版英文介面...');
    let restoreDir;
    let retainRestoreFiles = false;
    try {
        restoreDir = fs.mkdtempSync(path.join(resourcesDir, '.antigravity-restore-'));
        const candidate = path.join(restoreDir, 'app.asar');
        const previousBackup = path.join(restoreDir, 'previous.asar');
        if (fs.existsSync(asarPath)) fs.copyFileSync(asarPath, previousBackup);
        const macBundleForPlist = process.platform === 'darwin' ? resolveMacAppBundle(resourcesDir) : null;
        const plistPath = macBundleForPlist ? path.join(macBundleForPlist, 'Contents', 'Info.plist') : null;
        const plistBackup = plistPath && fs.existsSync(plistPath) ? fs.readFileSync(plistPath) : null;

        fs.copyFileSync(bakPath, candidate);
        readAsarLayout(candidate);
        replaceFileWithRetry(candidate, asarPath, !noKill);
        if (!resignAppOnMac(resourcesDir)) {
            try {
                if (fs.existsSync(previousBackup)) replaceFileWithRetry(previousBackup, asarPath, !noKill);
                if (plistBackup && plistPath) fs.writeFileSync(plistPath, plistBackup);
            } catch (rollbackError) {
                retainRestoreFiles = true;
                throw new Error(`macOS 還原簽章失敗且復原失敗，原檔案保留於 ${previousBackup}: ${rollbackError.message}`);
            }
            return false;
        }
    } catch (e) {
        console.error(`[錯誤] 還原備份失敗: ${e.message}`);
        return false;
    } finally {
        if (restoreDir && !retainRestoreFiles) {
            try { fs.rmSync(restoreDir, { recursive: true, force: true }); } catch (_e) {}
        }
    }
    console.log('[√] 官方原版 app.asar 已成功還原！');
    return true;
}

function getPrefsFilePath() {
    const baseDir = process.platform === 'win32'
        ? (process.env.APPDATA || process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Roaming'))
        : (process.platform === 'linux'
            ? resolveLinuxConfigBaseDir()
            : (process.env.XDG_CONFIG_HOME || path.join(resolveRealHome(), '.config')));
    return path.join(baseDir, 'Antigravity', 'localization-prefs.json');
}

function readPackVersion() {
    try {
        const pkgPath = path.join(__dirname, 'package.json');
        if (!fs.existsSync(pkgPath)) return null;
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
        return typeof pkg.version === 'string' && pkg.version.trim() ? pkg.version.trim() : null;
    } catch {
        return null;
    }
}

function isTemporaryRepoDir(dirPath = __dirname) {
    if (typeof dirPath !== 'string' || !dirPath.trim()) return false;
    const norm = dirPath.replace(/\\/g, '/').toLowerCase();
    return /\/downloads(\/|$)/.test(norm) || /\/appdata\/local\/temp(\/|$)/.test(norm) || /(^|\/)(temp|tmp)(\/|$)/.test(norm);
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
        const prevEntry = data[key] && typeof data[key] === 'object' ? data[key] : null;
        const locale = (pref && pref.locale === 'en') ? 'en' : 'zh-TW';
        const rawPolicy = (pref && pref.updatePolicy) || (prevEntry && prevEntry.updatePolicy);
        const updatePolicy = (rawPolicy === 'manual' || rawPolicy === 'notify' || rawPolicy === 'auto') ? rawPolicy : 'manual';
        const rawChannel = (pref && pref.updateChannel) || (prevEntry && prevEntry.updateChannel);
        const updateChannel = (rawChannel === 'auto' || rawChannel === 'mirror' || rawChannel === 'proxy' || rawChannel === 'direct') ? rawChannel : 'auto';

        data[key] = {
            locale,
            brandTitle: String((pref && pref.brandTitle) || (prevEntry && prevEntry.brandTitle) || 'english'),
            updatePolicy,
            updateChannel,
            updateMirrorUrl: (pref && typeof pref.updateMirrorUrl === 'string') ? pref.updateMirrorUrl : (prevEntry && typeof prevEntry.updateMirrorUrl === 'string' ? prevEntry.updateMirrorUrl : ''),
            updateProxyUrl: (pref && typeof pref.updateProxyUrl === 'string') ? pref.updateProxyUrl : (prevEntry && typeof prevEntry.updateProxyUrl === 'string' ? prevEntry.updateProxyUrl : ''),
            packVersion: (pref && pref.packVersion !== undefined) ? pref.packVersion : readPackVersion(),
            stagedVersion: (pref && pref.stagedVersion !== undefined) ? pref.stagedVersion : null,
            safeMode: typeof (pref && pref.safeMode) === 'boolean' ? pref.safeMode : false,
            probation: { pending: false, failures: 0 },
            repoRoot: __dirname,
            nodePath: process.execPath,
            lastCheckedAt: (pref && pref.lastCheckedAt !== undefined) ? pref.lastCheckedAt : (prevEntry && typeof prevEntry.lastCheckedAt === 'string' ? prevEntry.lastCheckedAt : null),
            lastKnownRemoteVersion: (pref && pref.lastKnownRemoteVersion !== undefined) ? pref.lastKnownRemoteVersion : (prevEntry && typeof prevEntry.lastKnownRemoteVersion === 'string' ? prevEntry.lastKnownRemoteVersion : null),
            updatedAt: new Date().toISOString()
        };
        const prefsDir = path.dirname(prefsPath);
        const dirExisted = fs.existsSync(prefsDir);
        fs.mkdirSync(prefsDir, { recursive: true });
        fs.writeFileSync(prefsPath, JSON.stringify(data, null, 2), 'utf8');
        if (process.platform !== 'win32' && process.getuid && process.getuid() === 0) {
            const sudoInfo = resolveSudoUserInfo();
            if (sudoInfo && sudoInfo.uid !== null && sudoInfo.gid !== null) {
                try {
                    if (!dirExisted) fs.chownSync(prefsDir, sudoInfo.uid, sudoInfo.gid);
                    fs.chownSync(prefsPath, sudoInfo.uid, sudoInfo.gid);
                } catch (_e) {}
            }
        }
    } catch (e) {
        console.warn(`[警告] 儲存偏好設定失敗: ${e.message}`);
    }
}

function splitCommandLineTokens(cmdLine) {
    if (typeof cmdLine !== 'string' || !cmdLine.trim()) return [];
    const tokens = [];
    let current = '';
    let quote = null;
    for (let i = 0; i < cmdLine.length; i++) {
        const ch = cmdLine[i];
        if (quote) {
            if (ch === quote) quote = null;
            else current += ch;
        } else if (ch === '"' || ch === "'") {
            quote = ch;
        } else if (/\s/.test(ch)) {
            if (current.length > 0) { tokens.push(current); current = ''; }
        } else {
            current += ch;
        }
    }
    if (current.length > 0) tokens.push(current);
    return tokens;
}

function extractSafeLaunchArgsFromCommandLine(cmdLine) {
    const tokens = splitCommandLineTokens(cmdLine);
    return tokens.length > 1 ? extractSafeLaunchArgsFromArgv(tokens.slice(1)) : [];
}

function detectRunningWindowsLaunchArgs(installDir, execFileSyncFn = child_process.execFileSync, platform = process.platform) {
    if (platform !== 'win32' || !installDir) return [];
    try {
        const out = execFileSyncFn(
            'powershell',
            ['-NoProfile', '-Command', "Get-CimInstance Win32_Process -Filter \"Name='Antigravity.exe'\" | Select-Object ExecutablePath,CommandLine | ConvertTo-Json -Compress"],
            { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000, windowsHide: true }
        );
        const trimmed = String(out || '').trim();
        if (!trimmed) return [];
        const parsed = JSON.parse(trimmed);
        const list = Array.isArray(parsed) ? parsed : [parsed];
        const targetDir = path.resolve(installDir).toLowerCase();
        const collected = [];
        const seen = new Set();
        for (const proc of list) {
            if (!proc || !proc.ExecutablePath || !proc.CommandLine) continue;
            if (path.dirname(path.resolve(String(proc.ExecutablePath))).toLowerCase() !== targetDir) continue;
            if (/--type=/.test(String(proc.CommandLine))) continue;
            for (const arg of extractSafeLaunchArgsFromCommandLine(String(proc.CommandLine))) {
                if (!seen.has(arg)) { seen.add(arg); collected.push(arg); }
            }
        }
        return collected;
    } catch (_e) {
        return [];
    }
}

function canRestartApp(installDir) {
    if (process.platform === 'win32') return fs.existsSync(path.join(installDir, 'Antigravity.exe'));
    if (process.platform === 'darwin') return isValidMacAppBundle(resolveMacAppBundle(installDir));
    if (process.platform === 'linux') return Boolean(findLinuxExecutable(installDir));
    return false;
}

function createLinePrompter({ input = process.stdin, output = process.stdout } = {}) {
    const readline = require('readline');
    const rl = readline.createInterface({ input, output });
    const queue = [];
    let waiter = null;
    let closed = false;
    rl.on('line', (line) => {
        if (waiter) { const fn = waiter; waiter = null; fn(line); }
        else queue.push(line);
    });
    rl.on('SIGINT', () => { closed = true; rl.close(); process.exit(130); });
    rl.on('close', () => { closed = true; if (waiter) { const fn = waiter; waiter = null; fn(''); } });
    return {
        ask(questionText) {
            if (output && typeof output.write === 'function') output.write(questionText);
            if (queue.length > 0) return Promise.resolve(queue.shift());
            if (closed) return Promise.resolve('');
            return new Promise((resolve) => { waiter = resolve; });
        },
        close() { rl.close(); }
    };
}

function promptInteractiveAction({ input = process.stdin, output = process.stdout, log = console.log, prompter = null } = {}) {
    const lines = [
        '',
        '====== Antigravity 臺灣繁體中文化管理工具 ======',
        '',
        '請選擇操作（安裝後可於「設定 → 應用程式設定」隨時免重啟切換繁中／英文）：',
        '[1] 安裝臺灣繁體中文化（預設）',
        '[2] 移除繁體中文化，還原官方原版英文'
    ];
    for (const line of lines) log(line);
    const runner = prompter || createLinePrompter({ input, output });
    return runner.ask('請輸入選項 [1/2]（直接按 Enter 預設為 1）：').then(choice => {
        if (!prompter) runner.close();
        return String(choice || '').trim() === '2' ? { action: 'uninstall' } : { action: 'install' };
    });
}

function checkSupportedNodeVersion() {
    const major = parseInt(String((process.versions && process.versions.node) || '0').split('.')[0], 10) || 0;
    if (major < 16) {
        console.error(`[錯誤] 目前 Node.js 版本過舊 (${process.versions.node})，請安裝 Node.js 18 LTS 以上版本。`);
        return false;
    }
    if (major < 18) {
        console.warn(`[警告] 偵測到 Node.js 版本為 ${process.versions.node}，建議升級至 18 LTS 以上版本。`);
    }
    return true;
}

async function main() {
    if (typeof require === 'function' && typeof module !== 'undefined' && require.main !== module) return;
    const args = process.argv.slice(2);
    if (args.includes('--version') || args.includes('-v')) {
        console.log(`antigravity-zh-tw v${readPackVersion() || '0.0.0'} (Antigravity 2.40.0+ 臺灣繁體中文套件)`);
        return;
    }

    let restore = false;
    let manualDir = '';
    let noKill = false;
    let interactive = false;

    for (let i = 0; i < args.length; i++) {
        if (args[i] === '--restore' || args[i] === '--huifu') {
            restore = true;
        } else if (args[i] === '--interactive') {
            interactive = true;
        } else if (args[i] === '--install-dir') {
            if (i + 1 >= args.length || !args[i + 1] || args[i + 1].startsWith('--')) {
                console.error('[錯誤] --install-dir 缺少有效的路徑參數！');
                process.exit(1);
            }
            manualDir = args[++i];
        } else if (args[i].startsWith('--install-dir=')) {
            manualDir = args[i].slice('--install-dir='.length);
            if (!manualDir) { console.error('[錯誤] --install-dir= 路徑不可為空！'); process.exit(1); }
        } else if (args[i] === '--no-kill') {
            noKill = true;
        } else if (args[i] === '--brand-title') {
            i++;
        }
    }

    if (!restore && !checkSupportedNodeVersion()) process.exit(1);

    if (interactive && !restore) {
        const picked = await promptInteractiveAction();
        if (picked.action === 'uninstall') restore = true;
    }

    const installDir = detectInstallationDir(manualDir);
    wasAppRunning = checkIfAppIsRunning(installDir);
    const relaunchArgs = (process.platform === 'win32' && wasAppRunning && !noKill)
        ? detectRunningWindowsLaunchArgs(installDir)
        : [];
    if (noKill) {
        console.log('[略過] 偵測到 --no-kill 參數，略過關閉 Antigravity 處理程序。');
    } else if (wasAppRunning) {
        closeAntigravityProcesses(installDir);
    }

    let resourcesDir = '';
    if (fs.existsSync(path.join(installDir, 'resources'))) resourcesDir = path.join(installDir, 'resources');
    else if (fs.existsSync(path.join(installDir, 'Contents', 'Resources'))) resourcesDir = path.join(installDir, 'Contents', 'Resources');
    else if (installDir.replace(/\\/g, '/').replace(/\/$/, '').toLowerCase().endsWith('/resources')) resourcesDir = installDir;
    else if (fs.existsSync(path.join(installDir, 'app.asar'))) resourcesDir = installDir;
    else resourcesDir = path.join(installDir, 'resources');

    if (!fs.existsSync(resourcesDir)) {
        console.error(`[錯誤] 無法定位有效的資源目錄 (resources): ${resourcesDir}`);
        process.exit(1);
    }

    if (!ensureWritePermission(resourcesDir)) {
        console.error('[錯誤] 目標目錄無法寫入，作業已中止。');
        process.exit(1);
    }

    let success = false;
    if (restore) {
        console.log('====== 正在移除繁體中文化並還原官方原版 ======');
        success = restoreOriginal(resourcesDir, noKill);
    } else {
        console.log('====== 正在套用 Antigravity 臺灣繁體中文化 ======');
        if (isTemporaryRepoDir(__dirname)) {
            console.log(`[提示] 目前套件位於暫存／下載目錄 (${__dirname})，建議移至固定資料夾（如 D:\\antigravity-zh-tw）以利後續自動恢復與線上更新。`);
        }
        success = installLocalization(resourcesDir, noKill);
        if (success) {
            saveLocalizationPref(installDir, { locale: 'zh-TW', brandTitle: BRAND_TITLE_MODE });
        }
    }

    const macAppBundle = process.platform === 'darwin' ? resolveMacAppBundle(installDir) : null;
    if (success && wasAppRunning && !noKill && canRestartApp(installDir)) {
        console.log('\n[啟動] 正在重新啟動 Antigravity...');
        try {
            if (process.platform === 'win32') {
                const child = child_process.spawn(path.join(installDir, 'Antigravity.exe'), relaunchArgs, {
                    detached: true,
                    stdio: 'ignore',
                    cwd: installDir
                });
                child.unref();
            } else if (process.platform === 'darwin') {
                if (process.env.SUDO_USER && process.env.SUDO_USER !== 'root') {
                    spawnCommandSync('sudo', ['-u', process.env.SUDO_USER, 'open', macAppBundle]);
                } else {
                    spawnCommandSync('open', [macAppBundle]);
                }
            } else if (process.platform === 'linux' && (process.env.DISPLAY || process.env.WAYLAND_DISPLAY)) {
                const launcher = findLinuxLauncher(installDir) || findLinuxExecutable(installDir);
                if (launcher) {
                    const sudoInfo = resolveSudoUserInfo();
                    let child;
                    if (process.getuid && process.getuid() === 0 && sudoInfo) {
                        const userEnv = [];
                        if (sudoInfo.home) userEnv.push(`HOME=${sudoInfo.home}`);
                        userEnv.push(...collectLinuxForwardEnvVars(LINUX_GUI_PROXY_ENV_KEYS));
                        child = child_process.spawn('sudo', ['-u', sudoInfo.user, 'env', ...userEnv, launcher], { detached: true, stdio: 'ignore' });
                    } else {
                        child = child_process.spawn(launcher, [], { detached: true, stdio: 'ignore' });
                    }
                    child.unref();
                }
            }
        } catch (e) {
            console.warn(`[警告] 重新啟動失敗: ${e.message}`);
        }
    }

    if (!success) process.exit(1);
    if (interactive && !restore) {
        console.log('\n提示：繁體中文化已安裝完成，後續可於「設定 → 應用程式設定」隨時免重啟切換繁體中文與英文。\n');
    }
}

main();

module.exports = {
    SIGNATURE_START,
    SIGNATURE_END,
    normalizeText,
    loadRawDictionary,
    loadDictionary,
    generateJs,
    buildModifierMap,
    installLocalization,
    restoreOriginal,
    readPackVersion,
    getPrefsFilePath,
    saveLocalizationPref,
    detectRunningWindowsLaunchArgs,
    extractSafeLaunchArgsFromCommandLine,
    promptInteractiveAction
};
