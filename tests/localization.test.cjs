'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const ROOT = path.resolve(__dirname, '..');
const { checkDicts } = require('../scripts/check_dicts');
const {
    generateJs,
    SIGNATURE_START,
    SIGNATURE_END
} = require('../localization_engine');
const {
    patchTrayJs,
    patchLoadingOverlayJs,
    patchMainProcessModule,
    MAIN_PROCESS_PATCH_TARGETS
} = require('../src/main_patches');
const {
    resolveRepoBaseUrl,
    getDefaultReleaseUrls,
    compareVersions,
    stageAndApplyUpdate,
    rollbackUpdate,
    validateBundleRelPath
} = require('../scripts/self_update');
const { buildReleaseBundle } = require('../scripts/build_release_bundle');

test('臺灣繁體詞典檔全數通過品質與臺灣術語規範檢查', () => {
    assert.equal(checkDicts(path.join(ROOT, 'dicts')), true);
});

test('generateJs 產出純臺灣繁體中文腳本，不含簡體字典與硬編碼第三方鏡像', () => {
    const js = generateJs();
    assert.ok(js.startsWith(SIGNATURE_START));
    assert.ok(js.endsWith(SIGNATURE_END));
    assert.ok(!js.includes('DICT_TW_PLACEHOLDER'));
    assert.ok(!js.includes('DICT_SC_PLACEHOLDER'));
    assert.ok(!js.includes('ghfast.top'));
    assert.ok(!js.includes('proxy_config'));
    assert.ok(js.includes('繁體中文（臺灣）'));
    assert.ok(js.includes('停止所有桌面代理'));
});

test('self_update 預設綁定 package.json 的 mathisart/antigravity-zh-tw', () => {
    assert.equal(resolveRepoBaseUrl(ROOT), 'https://github.com/mathisart/antigravity-zh-tw');
    const urls = getDefaultReleaseUrls(ROOT);
    assert.equal(urls.manifestUrl, 'https://github.com/mathisart/antigravity-zh-tw/releases/latest/download/manifest.json');
    assert.equal(urls.bundleUrl, 'https://github.com/mathisart/antigravity-zh-tw/releases/latest/download/runtime-bundle.json.gz');
});

test('版本比較正確支援官方版號與 _NNN 修訂號', () => {
    assert.equal(compareVersions('2.40.0_002', '2.40.0_001'), 1);
    assert.equal(compareVersions('2.40.0_001', '2.40.0'), 1);
    assert.equal(compareVersions('2.40.0_001', '2.40.0_001'), 0);
    assert.equal(compareVersions('2.39.0_003', '2.40.0_001'), -1);
});

test('validateBundleRelPath 拒絕路徑穿越與受保護路徑', () => {
    assert.equal(validateBundleRelPath('../evil.js').ok, false);
    assert.equal(validateBundleRelPath('/etc/passwd').ok, false);
    assert.equal(validateBundleRelPath('C:\\Windows\\evil.dll').ok, false);
    assert.equal(validateBundleRelPath('.git/config').ok, false);
    assert.equal(validateBundleRelPath('dicts/common.json').ok, true);
});

test('Antigravity 2.40.0 新增模組（formatRunningAgentsLabel / computerTray / desktopTrayController）修補正常', () => {
    assert.ok(MAIN_PROCESS_PATCH_TARGETS.includes('dist/computer/computerTray.js'));
    assert.ok(MAIN_PROCESS_PATCH_TARGETS.includes('dist/computer/desktopTrayController.js'));

    const sampleTray240 = `
function formatRunningAgentsLabel(count) {
    return ((count > 0 ? \`\${count}\` : 'No') +
        ' agent' +
        (count === 1 ? '' : 's') +
        ' running');
}
function createTray(actions, onClick) {
    tray.setContextMenu(contextMenu);
}
function insertTrayMenuItem(position, options) {}
`;
    const patchedTray = patchTrayJs(sampleTray240);
    assert.ok(patchedTray.includes('個代理執行中'));
    assert.ok(patchedTray.includes('無執行中的代理'));

    const sampleComputerTray = `
const n = new electron_1.Notification({
    title: row.status === 'needs_confirmation'
        ? 'An agent needs your confirmation'
        : 'An agent needs your permission',
});`;
    const patchedCT = patchMainProcessModule('dist/computer/computerTray.js', sampleComputerTray);
    assert.ok(patchedCT.includes('有代理需要您的確認'));
    assert.ok(patchedCT.includes('有代理需要您的權限'));

    const sampleDesktopTray = `
const STATUS_TEXT = {
    needs_confirmation: 'Needs confirmation',
    needs_permission: 'Needs permission',
    in_control: "You're in control",
    working: 'Working',
};
items.push({ label: 'Review in Hub', click: () => a.review(r) });
items.push({
    label: r.status === 'needs_confirmation' ? 'Deny && Stop' : 'Stop',
    click: () => a.stop(r.actorId),
});
const out = [{ id: 'x', label: 'Stop all desktop agents', click: () => {} }];
`;
    const patchedDT = patchMainProcessModule('dist/computer/desktopTrayController.js', sampleDesktopTray);
    assert.ok(patchedDT.includes('需要確認'));
    assert.ok(patchedDT.includes('由您控制中'));
    assert.ok(patchedDT.includes('在控制中心檢視'));
    assert.ok(patchedDT.includes('拒絕並停止'));
    assert.ok(patchedDT.includes('停止所有桌面代理'));

    // 2.40.0 純 SVG loadingOverlay 應原樣略過不報錯
    const svgLoading = '<html><body><svg class="logo"></svg></body></html>';
    assert.equal(patchLoadingOverlayJs(svgLoading), svgLoading);
});

test('buildReleaseBundle 與 self_update 端到端下載、SHA-256 驗證與一鍵復原', async () => {
    const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-tw-update-test-'));
    const outDir = path.join(tmpBase, 'dist_release');
    const mockRepo = path.join(tmpBase, 'mock_repo');

    try {
        // 建立 2.40.0_002 測試更新封包
        const built = buildReleaseBundle({
            repoRoot: ROOT,
            outDir,
            version: '2.40.0_002',
            notes: '測試更新版本'
        });
        assert.ok(fs.existsSync(built.manifestPath));
        assert.ok(fs.existsSync(built.bundlePath));

        // 建立舊版 2.40.0_001 本機模擬套件目錄
        fs.mkdirSync(mockRepo, { recursive: true });
        fs.writeFileSync(path.join(mockRepo, 'package.json'), JSON.stringify({ name: 'antigravity-zh-tw', version: '2.40.0_001' }, null, 2));

        // 啟動本機測試 HTTP 伺服器提供 manifest.json 與 runtime-bundle.json.gz
        const server = http.createServer((req, res) => {
            if (req.url === '/manifest.json') {
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(fs.readFileSync(built.manifestPath));
            } else if (req.url === '/runtime-bundle.json.gz') {
                res.writeHead(200, { 'Content-Type': 'application/gzip' });
                res.end(fs.readFileSync(built.bundlePath));
            } else {
                res.writeHead(404);
                res.end('Not found');
            }
        });
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
        const { port } = server.address();

        try {
            const applyRes = await stageAndApplyUpdate({
                repoRoot: mockRepo,
                manifestUrl: `http://127.0.0.1:${port}/manifest.json`,
                transports: [{ kind: 'direct', label: 'direct (test)' }]
            });
            assert.equal(applyRes.ok, true, applyRes.error);
            assert.equal(applyRes.updated, true);
            assert.equal(applyRes.version, '2.40.0_002');
            assert.ok(fs.existsSync(path.join(mockRepo, 'localization_engine.js')));
            assert.ok(fs.existsSync(path.join(mockRepo, 'dicts', 'common.json')));

            // 測試復原上一版
            const rbRes = rollbackUpdate({ repoRoot: mockRepo });
            assert.equal(rbRes.ok, true, rbRes.error);
            assert.equal(rbRes.restoredVersion, '2.40.0_001');
            const restoredPkg = JSON.parse(fs.readFileSync(path.join(mockRepo, 'package.json'), 'utf8'));
            assert.equal(restoredPkg.version, '2.40.0_001');
        } finally {
            await new Promise(resolve => server.close(resolve));
        }
    } finally {
        fs.rmSync(tmpBase, { recursive: true, force: true });
    }
});
