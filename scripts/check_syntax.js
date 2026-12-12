'use strict';

const fs = require('node:fs');
const path = require('node:path');
const child_process = require('node:child_process');

const root = path.resolve(__dirname, '..');
const targets = ['localization_engine.js'];

for (const dir of ['src', 'scripts', 'tests']) {
    const fullDir = path.join(root, dir);
    if (!fs.existsSync(fullDir)) continue;
    for (const entry of fs.readdirSync(fullDir, { withFileTypes: true })) {
        if (entry.isFile() && /\.(?:js|cjs)$/i.test(entry.name)) {
            targets.push(path.join(dir, entry.name));
        }
    }
}

let failed = 0;
for (const rel of targets) {
    const full = path.join(root, rel);
    const res = child_process.spawnSync(process.execPath, ['--check', full], {
        encoding: 'utf8',
        windowsHide: true
    });
    if (res.status !== 0) {
        failed++;
        console.error(`[語法錯誤] ${rel}:\n${res.stderr || (res.error && res.error.message) || ''}`);
    }
}

if (failed > 0) {
    console.error(`[失敗] 共 ${failed} 個檔案未通過語法檢查。`);
    process.exit(1);
}
console.log(`[通過] 已完成 ${targets.length} 個檔案的語法檢查。`);
