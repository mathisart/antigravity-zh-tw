'use strict';

/**
 * self_update.js — antigravity-zh-tw 原子自更新與復原引擎
 *
 * 設計原則：
 * - 零第三方套件相依，僅使用 Node.js 內建模組與 ../src/net_transport
 * - 自動從 package.json 的 repository 欄位解析 GitHub Releases 靜態下載網址
 * - 不解壓 .zip，僅以 zlib.gunzipSync + JSON.parse 跨平台還原檔案
 * - 嚴格拒絕越界路徑、受保護目錄及未提交修改的 Git 儲存庫
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const child_process = require('node:child_process');
const { URL } = require('node:url');
const { fetchBufferWithCascade, resolveTransportChain } = require('../src/net_transport');

const CURRENT_UPDATER_VERSION = 1;
const FALLBACK_REPO_URL = 'https://github.com/mathisart/antigravity-zh-tw';
const STAGING_DIR_NAME = '.update_staging';
const BACKUP_DIR_NAME = '.backup_prev';
const BACKUP_META_NAME = '.meta.json';

const PROTECTED_SEGMENTS_LOWER = new Set([
    'scratch',
    'node_modules',
    '.git',
    '.backup_prev',
    '.update_staging',
    'localization-prefs.json'
]);

function resolveRepoBaseUrl(repoRoot = path.resolve(__dirname, '..')) {
    try {
        const pkgPath = path.join(repoRoot, 'package.json');
        if (fs.existsSync(pkgPath)) {
            const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
            const rawRepo = typeof pkg.repository === 'string'
                ? pkg.repository
                : (pkg.repository && typeof pkg.repository.url === 'string' ? pkg.repository.url : '');
            const cleaned = rawRepo.trim().replace(/^git\+/, '').replace(/\.git$/i, '').replace(/\/+$/, '');
            if (/^https?:\/\/[^/]+\/[^/]+\/[^/]+$/i.test(cleaned)) {
                return cleaned;
            }
        }
    } catch {
        // 忽略讀取失敗，改用預設儲存庫網址
    }
    return FALLBACK_REPO_URL;
}

function getDefaultReleaseUrls(repoRoot = path.resolve(__dirname, '..')) {
    const base = resolveRepoBaseUrl(repoRoot);
    return {
        manifestUrl: `${base}/releases/latest/download/manifest.json`,
        bundleUrl: `${base}/releases/latest/download/runtime-bundle.json.gz`
    };
}

const { manifestUrl: DEFAULT_MANIFEST_URL, bundleUrl: DEFAULT_BUNDLE_URL } = getDefaultReleaseUrls();

function sha256Hex(buffer) {
    return crypto.createHash('sha256').update(buffer).digest('hex');
}

function isValidSha256(str) {
    return typeof str === 'string' && /^[a-f0-9]{64}$/i.test(str);
}

function parseVersionTuple(raw) {
    const cleaned = String(raw || '').trim().replace(/^v/i, '');
    if (!cleaned) return [0, 0, 0, 0];
    const splitMatch = cleaned.match(/^([^_-]+)(?:[_-](.+))?$/);
    const baseStr = splitMatch ? splitMatch[1] : cleaned;
    const suffixStr = splitMatch && splitMatch[2] ? splitMatch[2] : '';

    const parts = baseStr.split('.').map((p) => {
        const n = Number.parseInt(p, 10);
        return Number.isFinite(n) && n >= 0 ? n : 0;
    });
    while (parts.length < 3) parts.push(0);

    let rev = 0;
    if (parts.length >= 4) {
        rev = parts[3];
    } else if (suffixStr) {
        const revMatch = suffixStr.match(/(\d+)/);
        if (revMatch) {
            const n = Number.parseInt(revMatch[1], 10);
            if (Number.isFinite(n) && n >= 0) rev = n;
        }
    }
    return [parts[0], parts[1], parts[2], rev];
}

function compareVersions(a, b) {
    const pa = parseVersionTuple(a);
    const pb = parseVersionTuple(b);
    for (let i = 0; i < 4; i += 1) {
        if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
    }
    return 0;
}

function readLocalPackageVersion(repoRoot) {
    try {
        const pkgPath = path.join(repoRoot, 'package.json');
        if (!fs.existsSync(pkgPath)) return '0.0.0';
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
        return typeof pkg.version === 'string' && pkg.version.trim() ? pkg.version.trim() : '0.0.0';
    } catch {
        return '0.0.0';
    }
}

function validateBundleRelPath(relPath) {
    if (typeof relPath !== 'string' || !relPath.trim()) {
        return { ok: false, reason: 'unsafe_path', error: '檔案路徑不可為空' };
    }
    if (relPath.includes('\0') || relPath.startsWith('/') || relPath.startsWith('\\') || /^[A-Za-z]:/.test(relPath) || path.isAbsolute(relPath)) {
        return { ok: false, reason: 'unsafe_path', error: `禁止使用絕對路徑: ${relPath}` };
    }
    const normalized = relPath.replace(/\\/g, '/');
    const segments = normalized.split('/');
    for (const seg of segments) {
        if (!seg || seg === '.' || seg === '..') {
            return { ok: false, reason: 'unsafe_path', error: `禁止越界路徑片段: ${relPath}` };
        }
        if (PROTECTED_SEGMENTS_LOWER.has(seg.toLowerCase())) {
            return { ok: false, reason: 'protected_path_violation', error: `禁止修改受保護路徑: ${relPath}` };
        }
    }
    return { ok: true, normalized, segments };
}

function checkDirtyGitRepo(repoRoot, spawnSyncFn = child_process.spawnSync) {
    const gitMarker = path.join(repoRoot, '.git');
    if (!fs.existsSync(gitMarker)) {
        return { isGitRepo: false, dirty: false };
    }
    const res = spawnSyncFn('git', ['status', '--porcelain'], {
        cwd: repoRoot,
        encoding: 'utf8',
        windowsHide: true,
        timeout: 5000
    });
    if (!res || res.error || res.status !== 0) {
        const detail = (res && (res.stderr || (res.error && res.error.message))) || 'git status 執行失敗';
        return {
            isGitRepo: true,
            dirty: true,
            reason: 'git_check_failed',
            error: `偵測到 .git 目錄但無法確認工作區狀態，已拒絕覆寫: ${String(detail).trim()}`
        };
    }
    const output = String(res.stdout || '').trim();
    if (output.length > 0) {
        return {
            isGitRepo: true,
            dirty: true,
            reason: 'dirty_git_repo',
            error: '偵測到 Git 儲存庫有尚未提交的變更，已拒絕覆寫更新（請先提交或清理變更）'
        };
    }
    return { isGitRepo: true, dirty: false };
}

function validateManifest(manifest) {
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
        return { ok: false, reason: 'invalid_manifest', error: 'manifest.json 格式無效' };
    }
    if (manifest.schemaVersion !== 1) {
        return { ok: false, reason: 'unsupported_schema', error: `不支援的清單協定版本: ${manifest.schemaVersion}` };
    }
    if (typeof manifest.minUpdaterVersion === 'number' && manifest.minUpdaterVersion > CURRENT_UPDATER_VERSION) {
        return {
            ok: false,
            reason: 'updater_too_old',
            error: `目前更新器版本 (${CURRENT_UPDATER_VERSION}) 低於所需最低版本 (${manifest.minUpdaterVersion})，請手動下載最新版`
        };
    }
    if (typeof manifest.version !== 'string' || !manifest.version.trim()) {
        return { ok: false, reason: 'invalid_manifest', error: 'manifest.json 缺少有效的 version 欄位' };
    }
    if (!isValidSha256(manifest.bundleSha256)) {
        return { ok: false, reason: 'invalid_manifest', error: 'manifest.json 缺少有效的 bundleSha256' };
    }
    if (!Number.isInteger(manifest.bundleSize) || manifest.bundleSize <= 0) {
        return { ok: false, reason: 'invalid_manifest', error: 'manifest.json 缺少有效的 bundleSize' };
    }
    return { ok: true };
}

async function checkUpdate({
    repoRoot = path.resolve(__dirname, '..'),
    env = undefined,
    manifestUrl = undefined,
    transports = undefined,
    updateChannel = undefined,
    updateMirrorUrl = undefined,
    updateProxyUrl = undefined,
    timeoutMs = undefined,
    tlsOptions = undefined
} = {}) {
    const resolvedManifestUrl = manifestUrl || getDefaultReleaseUrls(repoRoot).manifestUrl;
    const localVersion = readLocalPackageVersion(repoRoot);
    const res = await fetchBufferWithCascade(resolvedManifestUrl, {
        env,
        transports,
        updateChannel,
        updateMirrorUrl,
        updateProxyUrl,
        timeoutMs,
        tlsOptions
    });
    if (!res.ok) {
        const isNotFound = res.statusCode === 404;
        return {
            ok: false,
            reason: isNotFound ? 'manifest_not_found' : 'manifest_fetch_failed',
            hasUpdate: false,
            localVersion,
            remoteVersion: null,
            notes: '',
            transport: null,
            error: isNotFound
                ? '遠端 GitHub Release 尚未發佈自更新清單 (manifest.json, HTTP 404)，待新版發佈後即可線上檢查更新'
                : `取得更新清單失敗: ${res.error}`,
            attempts: res.attempts
        };
    }

    let manifest;
    try {
        manifest = JSON.parse(res.buffer.toString('utf8'));
    } catch (err) {
        return {
            ok: false,
            hasUpdate: false,
            localVersion,
            remoteVersion: null,
            notes: '',
            transport: res.transportLabel,
            error: `解析 manifest.json 失敗: ${err.message}`,
            attempts: res.attempts
        };
    }

    const check = validateManifest(manifest);
    if (!check.ok) {
        return {
            ok: false,
            reason: check.reason,
            hasUpdate: false,
            localVersion,
            remoteVersion: manifest.version || null,
            notes: '',
            transport: res.transportLabel,
            error: check.error,
            attempts: res.attempts
        };
    }

    const hasUpdate = compareVersions(manifest.version, localVersion) > 0;
    return {
        ok: true,
        hasUpdate,
        localVersion,
        remoteVersion: manifest.version,
        notes: typeof manifest.notes === 'string' ? manifest.notes : '',
        publishedAt: manifest.publishedAt || null,
        manifest,
        transport: res.transportLabel,
        attempts: res.attempts
    };
}

function replaceFileAtomically(srcPath, destPath) {
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    try {
        fs.renameSync(srcPath, destPath);
    } catch (err) {
        if (err && (err.code === 'EXDEV' || err.code === 'EPERM' || err.code === 'EACCES' || err.code === 'EEXIST')) {
            fs.copyFileSync(srcPath, destPath);
            fs.unlinkSync(srcPath);
            return;
        }
        throw err;
    }
}

function safeRmDir(dirPath) {
    if (fs.existsSync(dirPath)) {
        fs.rmSync(dirPath, { recursive: true, force: true });
    }
}

function hasRollbackBackup(repoRoot = path.resolve(__dirname, '..')) {
    return fs.existsSync(path.join(repoRoot, BACKUP_DIR_NAME, BACKUP_META_NAME));
}

function readBackupMeta(repoRoot = path.resolve(__dirname, '..')) {
    const metaPath = path.join(repoRoot, BACKUP_DIR_NAME, BACKUP_META_NAME);
    if (!fs.existsSync(metaPath)) return null;
    try {
        return JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    } catch {
        return null;
    }
}

function resolveSyntaxCheckSpawn({
    nodePath = null,
    execPath = process.execPath,
    isElectron = Boolean(process.versions && process.versions.electron),
    baseEnv = process.env,
    existsSync = fs.existsSync
} = {}) {
    const trimmed = typeof nodePath === 'string' ? nodePath.trim() : '';
    if (trimmed && existsSync(trimmed)) {
        return { cmd: trimmed, env: undefined };
    }
    if (isElectron) {
        return { cmd: execPath, env: { ...baseEnv, ELECTRON_RUN_AS_NODE: '1' } };
    }
    return { cmd: execPath, env: undefined };
}

async function stageAndApplyUpdate({
    repoRoot = path.resolve(__dirname, '..'),
    nodePath = null,
    env = undefined,
    manifestUrl = undefined,
    bundleUrl = null,
    transports = undefined,
    updateChannel = undefined,
    updateMirrorUrl = undefined,
    updateProxyUrl = undefined,
    timeoutMs = undefined,
    tlsOptions = undefined,
    force = false,
    spawnSyncFn = child_process.spawnSync
} = {}) {
    const defaults = getDefaultReleaseUrls(repoRoot);
    const resolvedManifestUrl = manifestUrl || defaults.manifestUrl;

    const gitGuard = checkDirtyGitRepo(repoRoot, spawnSyncFn);
    if (gitGuard.dirty) {
        return { ok: false, reason: gitGuard.reason, error: gitGuard.error };
    }

    const checkRes = await checkUpdate({
        repoRoot,
        env,
        manifestUrl: resolvedManifestUrl,
        transports,
        updateChannel,
        updateMirrorUrl,
        updateProxyUrl,
        timeoutMs,
        tlsOptions
    });
    if (!checkRes.ok) {
        return {
            ok: false,
            reason: checkRes.reason || 'manifest_fetch_failed',
            error: checkRes.error,
            attempts: checkRes.attempts
        };
    }
    if (!checkRes.hasUpdate && !force) {
        return {
            ok: true,
            updated: false,
            alreadyLatest: true,
            version: checkRes.localVersion,
            remoteVersion: checkRes.remoteVersion,
            transport: checkRes.transport
        };
    }

    const { manifest, localVersion } = checkRes;
    const resolvedBundleUrl = bundleUrl
        || (manifest.bundleFile ? new URL(manifest.bundleFile, resolvedManifestUrl).href : defaults.bundleUrl);

    const dlRes = await fetchBufferWithCascade(resolvedBundleUrl, {
        env,
        transports,
        updateChannel,
        updateMirrorUrl,
        updateProxyUrl,
        timeoutMs,
        tlsOptions
    });
    if (!dlRes.ok) {
        return {
            ok: false,
            reason: 'bundle_download_failed',
            error: `下載更新封包失敗: ${dlRes.error}`,
            attempts: dlRes.attempts
        };
    }
    if (dlRes.buffer.length !== manifest.bundleSize) {
        return {
            ok: false,
            reason: 'bundle_size_mismatch',
            error: `更新封包大小不符：預期 ${manifest.bundleSize} 位元組，實際 ${dlRes.buffer.length} 位元組`
        };
    }
    const actualBundleHash = sha256Hex(dlRes.buffer);
    if (actualBundleHash.toLowerCase() !== manifest.bundleSha256.toLowerCase()) {
        return {
            ok: false,
            reason: 'bundle_sha256_mismatch',
            error: `更新封包 SHA-256 驗證失敗：預期 ${manifest.bundleSha256}，實際 ${actualBundleHash}`
        };
    }

    let bundle;
    try {
        const jsonBuf = zlib.gunzipSync(dlRes.buffer);
        bundle = JSON.parse(jsonBuf.toString('utf8'));
    } catch (err) {
        return {
            ok: false,
            reason: 'bundle_corrupt',
            error: `解壓或解析 runtime-bundle.json.gz 失敗: ${err.message}`
        };
    }

    if (!bundle || bundle.schemaVersion !== 1 || bundle.version !== manifest.version || !bundle.files || typeof bundle.files !== 'object' || Array.isArray(bundle.files)) {
        return {
            ok: false,
            reason: 'bundle_invalid',
            error: 'runtime-bundle.json.gz 內容結構或版本號與 manifest 不一致'
        };
    }

    const entries = Object.entries(bundle.files);
    if (entries.length === 0) {
        return {
            ok: false,
            reason: 'bundle_empty',
            error: 'runtime-bundle.json.gz 未包含任何檔案'
        };
    }

    const decodedFiles = [];
    for (const [relPath, entry] of entries) {
        const pathCheck = validateBundleRelPath(relPath);
        if (!pathCheck.ok) {
            return { ok: false, reason: pathCheck.reason, error: pathCheck.error };
        }
        if (!entry || typeof entry !== 'object' || typeof entry.content !== 'string' || !isValidSha256(entry.sha256)) {
            return { ok: false, reason: 'invalid_file_entry', error: `更新封包檔案項目格式無效: ${relPath}` };
        }
        let bytes;
        if (entry.encoding === 'base64') {
            bytes = Buffer.from(entry.content, 'base64');
        } else if (entry.encoding === 'utf8') {
            bytes = Buffer.from(entry.content, 'utf8');
        } else {
            return { ok: false, reason: 'unsupported_encoding', error: `不支援的檔案編碼 (${entry.encoding}): ${relPath}` };
        }
        const fileHash = sha256Hex(bytes);
        if (fileHash.toLowerCase() !== entry.sha256.toLowerCase()) {
            return {
                ok: false,
                reason: 'file_sha256_mismatch',
                error: `檔案 SHA-256 驗證失敗 (${relPath})：預期 ${entry.sha256}，實際 ${fileHash}`
            };
        }
        if (manifest.files && manifest.files[relPath]) {
            const mf = manifest.files[relPath];
            if (mf.sha256 && mf.sha256.toLowerCase() !== fileHash.toLowerCase()) {
                return { ok: false, reason: 'manifest_file_mismatch', error: `檔案與 manifest 雜湊值不一致: ${relPath}` };
            }
            if (typeof mf.size === 'number' && mf.size !== bytes.length) {
                return { ok: false, reason: 'manifest_file_mismatch', error: `檔案與 manifest 大小不一致: ${relPath}` };
            }
        }
        decodedFiles.push({
            relPath: pathCheck.normalized,
            bytes,
            mode: entry.mode || null
        });
    }

    const stagingDir = path.join(repoRoot, STAGING_DIR_NAME);
    const backupDir = path.join(repoRoot, BACKUP_DIR_NAME);
    safeRmDir(stagingDir);

    try {
        fs.mkdirSync(stagingDir, { recursive: true });
        const jsToCheck = [];
        for (const item of decodedFiles) {
            const stagedPath = path.join(stagingDir, ...item.relPath.split('/'));
            fs.mkdirSync(path.dirname(stagedPath), { recursive: true });
            fs.writeFileSync(stagedPath, item.bytes);
            if (item.mode === '0755' && process.platform !== 'win32') {
                fs.chmodSync(stagedPath, 0o755);
            }
            if (item.relPath === 'localization_engine.js' || /^(src|scripts)\/[^/]+\.js$/i.test(item.relPath)) {
                jsToCheck.push({ relPath: item.relPath, stagedPath });
            }
        }

        const checkSpawn = resolveSyntaxCheckSpawn({ nodePath });
        const checkOpts = {
            encoding: 'utf8',
            windowsHide: true,
            timeout: 10000,
            ...(checkSpawn.env ? { env: checkSpawn.env } : {})
        };
        for (const jsFile of jsToCheck) {
            const syntax = spawnSyncFn(checkSpawn.cmd, ['--check', jsFile.stagedPath], checkOpts);
            if (!syntax || syntax.error || syntax.status !== 0) {
                const detail = (syntax && (syntax.stderr || (syntax.error && syntax.error.message))) || '語法檢查失敗';
                safeRmDir(stagingDir);
                return {
                    ok: false,
                    reason: 'syntax_check_failed',
                    error: `核心檔案語法檢查失敗 (${jsFile.relPath}): ${String(detail).trim()}`
                };
            }
        }

        safeRmDir(backupDir);
        fs.mkdirSync(backupDir, { recursive: true });
        const replacedFiles = [];
        const addedFiles = [];

        for (const item of decodedFiles) {
            const destPath = path.join(repoRoot, ...item.relPath.split('/'));
            if (fs.existsSync(destPath)) {
                const backupPath = path.join(backupDir, ...item.relPath.split('/'));
                fs.mkdirSync(path.dirname(backupPath), { recursive: true });
                fs.copyFileSync(destPath, backupPath);
                replacedFiles.push({ relPath: item.relPath, mode: item.mode || null });
            } else {
                addedFiles.push(item.relPath);
            }
        }

        const backupMeta = {
            schemaVersion: 1,
            version: localVersion,
            targetVersion: manifest.version,
            replacedFiles,
            addedFiles,
            createdAt: new Date().toISOString()
        };
        fs.writeFileSync(path.join(backupDir, BACKUP_META_NAME), JSON.stringify(backupMeta, null, 2) + '\n', 'utf8');

        for (const item of decodedFiles) {
            const stagedPath = path.join(stagingDir, ...item.relPath.split('/'));
            const destPath = path.join(repoRoot, ...item.relPath.split('/'));
            replaceFileAtomically(stagedPath, destPath);
            if (item.mode === '0755' && process.platform !== 'win32') {
                fs.chmodSync(destPath, 0o755);
            }
        }

        safeRmDir(stagingDir);
        return {
            ok: true,
            updated: true,
            previousVersion: localVersion,
            version: manifest.version,
            notes: checkRes.notes,
            transport: dlRes.transportLabel,
            fileCount: decodedFiles.length,
            hasRollback: true
        };
    } catch (err) {
        safeRmDir(stagingDir);
        return {
            ok: false,
            reason: 'apply_failed',
            error: `寫入更新檔案失敗: ${err.message}`
        };
    }
}

function rollbackUpdate({ repoRoot = path.resolve(__dirname, '..') } = {}) {
    const backupDir = path.join(repoRoot, BACKUP_DIR_NAME);
    const meta = readBackupMeta(repoRoot);
    if (!meta || !Array.isArray(meta.replacedFiles)) {
        return {
            ok: false,
            reason: 'no_backup',
            error: '找不到可復原的上一版本備份 (.backup_prev)'
        };
    }

    try {
        for (const entry of meta.replacedFiles) {
            const relPath = typeof entry === 'string' ? entry : entry.relPath;
            const pathCheck = validateBundleRelPath(relPath);
            if (!pathCheck.ok) {
                return { ok: false, reason: pathCheck.reason, error: pathCheck.error };
            }
            const srcPath = path.join(backupDir, ...pathCheck.segments);
            if (!fs.existsSync(srcPath)) {
                return { ok: false, reason: 'backup_incomplete', error: `備份檔案遺失，無法復原: ${relPath}` };
            }
            const destPath = path.join(repoRoot, ...pathCheck.segments);
            fs.mkdirSync(path.dirname(destPath), { recursive: true });
            fs.copyFileSync(srcPath, destPath);
            const mode = typeof entry === 'object' && entry.mode;
            if (mode === '0755' && process.platform !== 'win32') {
                fs.chmodSync(destPath, 0o755);
            }
        }

        if (Array.isArray(meta.addedFiles)) {
            for (const relPath of meta.addedFiles) {
                const pathCheck = validateBundleRelPath(relPath);
                if (!pathCheck.ok) continue;
                const targetPath = path.join(repoRoot, ...pathCheck.segments);
                if (fs.existsSync(targetPath)) {
                    fs.unlinkSync(targetPath);
                }
            }
        }

        safeRmDir(backupDir);
        return { ok: true, restoredVersion: meta.version || '0.0.0' };
    } catch (err) {
        return { ok: false, reason: 'rollback_failed', error: `復原上一版本失敗: ${err.message}` };
    }
}

function parseCliArgs(argv) {
    const out = {
        mode: 'check',
        json: false,
        force: false,
        repoRoot: path.resolve(__dirname, '..'),
        manifestUrl: undefined,
        updateChannel: undefined,
        updateMirrorUrl: undefined,
        updateProxyUrl: undefined,
        timeoutMs: undefined
    };
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg === '--check') out.mode = 'check';
        else if (arg === '--apply') out.mode = 'apply';
        else if (arg === '--rollback') out.mode = 'rollback';
        else if (arg === '--json') out.json = true;
        else if (arg === '--force') out.force = true;
        else if (arg === '--repo-root' && argv[i + 1]) out.repoRoot = path.resolve(argv[++i]);
        else if (arg.startsWith('--repo-root=')) out.repoRoot = path.resolve(arg.slice('--repo-root='.length));
        else if (arg === '--manifest-url' && argv[i + 1]) out.manifestUrl = argv[++i];
        else if (arg.startsWith('--manifest-url=')) out.manifestUrl = arg.slice('--manifest-url='.length);
        else if (arg === '--channel' && argv[i + 1]) out.updateChannel = argv[++i];
        else if (arg.startsWith('--channel=')) out.updateChannel = arg.slice('--channel='.length);
        else if (arg === '--mirror-url' && argv[i + 1]) out.updateMirrorUrl = argv[++i];
        else if (arg.startsWith('--mirror-url=')) out.updateMirrorUrl = arg.slice('--mirror-url='.length);
        else if (arg === '--proxy-url' && argv[i + 1]) out.updateProxyUrl = argv[++i];
        else if (arg.startsWith('--proxy-url=')) out.updateProxyUrl = arg.slice('--proxy-url='.length);
        else if (arg === '--timeout' && argv[i + 1]) out.timeoutMs = Number(argv[++i]);
        else if (arg.startsWith('--timeout=')) out.timeoutMs = Number(arg.slice('--timeout='.length));
    }
    return out;
}

async function runCli(argv = process.argv.slice(2)) {
    const opts = parseCliArgs(argv);
    let result;
    if (opts.mode === 'rollback') {
        result = rollbackUpdate({ repoRoot: opts.repoRoot });
    } else if (opts.mode === 'apply') {
        result = await stageAndApplyUpdate({
            repoRoot: opts.repoRoot,
            manifestUrl: opts.manifestUrl,
            updateChannel: opts.updateChannel,
            updateMirrorUrl: opts.updateMirrorUrl,
            updateProxyUrl: opts.updateProxyUrl,
            timeoutMs: opts.timeoutMs,
            force: opts.force
        });
    } else {
        result = await checkUpdate({
            repoRoot: opts.repoRoot,
            manifestUrl: opts.manifestUrl,
            updateChannel: opts.updateChannel,
            updateMirrorUrl: opts.updateMirrorUrl,
            updateProxyUrl: opts.updateProxyUrl,
            timeoutMs: opts.timeoutMs
        });
    }

    if (opts.json) {
        process.stdout.write(JSON.stringify(result) + '\n');
    } else if (result.ok) {
        if (opts.mode === 'rollback') {
            console.log(`[自更新] 已復原至上一版本 v${result.restoredVersion}`);
        } else if (opts.mode === 'apply') {
            if (result.alreadyLatest) {
                console.log(`[自更新] 目前已是最新版本 v${result.version}`);
            } else {
                console.log(`[自更新] 已更新至 v${result.version}（通道: ${result.transport}）`);
            }
        } else if (result.hasUpdate) {
            console.log(`[自更新] 發現新版本 v${result.remoteVersion}（目前 v${result.localVersion}，通道: ${result.transport}）`);
        } else {
            console.log(`[自更新] 目前已是最新版本 v${result.localVersion}`);
        }
    } else {
        console.error(`[自更新失敗] ${result.error}`);
    }

    process.exitCode = result.ok ? 0 : 1;
    return result;
}

if (require.main === module) {
    runCli();
}

module.exports = {
    CURRENT_UPDATER_VERSION,
    FALLBACK_REPO_URL,
    DEFAULT_MANIFEST_URL,
    DEFAULT_BUNDLE_URL,
    PROTECTED_SEGMENTS_LOWER,
    resolveRepoBaseUrl,
    getDefaultReleaseUrls,
    compareVersions,
    readLocalPackageVersion,
    validateBundleRelPath,
    checkDirtyGitRepo,
    hasRollbackBackup,
    readBackupMeta,
    resolveTransportChain,
    resolveSyntaxCheckSpawn,
    checkUpdate,
    stageAndApplyUpdate,
    rollbackUpdate,
    runCli
};
