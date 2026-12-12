'use strict';

/**
 * net_transport.js — 零相依網路傳輸層
 *
 * 僅使用 Node.js 內建模組，不耦合 Electron。
 * 支援：
 * - 環境變數代理、作業系統代理（Windows 登錄檔 / macOS scutil）、自訂代理（SOCKS5 / HTTP / HTTPS）、直連與自訂鏡像
 * - RFC 1928 SOCKS5 隧道（強制遠端網域解析 ATYP=0x03，支援 RFC 1929 帳號密碼驗證）
 * - HTTP CONNECT 隧道（相容 http:// 與 https:// 代理伺服器）
 * - 多通道串接與 301/302/307/308 重新導向處理、本機代理快速略過與硬逾時保護
 */

const net = require('node:net');
const tls = require('node:tls');
const http = require('node:http');
const https = require('node:https');
const child_process = require('node:child_process');
const { URL } = require('node:url');

const DEFAULT_TIMEOUT_MS = 4000;
const DEFAULT_LOCAL_PROXY_TIMEOUT_MS = 500;
const DEFAULT_MAX_REDIRECTS = 5;
const DEFAULT_MAX_BYTES = 50 * 1024 * 1024;
const REDIRECT_CODES = new Set([301, 302, 307, 308]);
const SUPPORTED_PROXY_TYPES = new Set(['socks5', 'socks5h', 'http', 'https']);
const DEFAULT_PROXY_PORTS = { socks5: 1080, http: 80, https: 443 };
const SOCKS5_REPLY_MESSAGES = {
    0x01: '代理伺服器內部錯誤',
    0x02: '代理規則拒絕連線',
    0x03: '目標網路無法連線',
    0x04: '目標主機無法連線',
    0x05: '目標拒絕連線',
    0x06: 'TTL 逾時',
    0x07: '不支援的 SOCKS5 命令',
    0x08: '不支援的位址類型'
};

function stripBrackets(host) {
    if (typeof host !== 'string') return '';
    return host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
}

function isLocalHost(host) {
    const h = stripBrackets(String(host || '').trim()).toLowerCase();
    return h === '127.0.0.1' || h === 'localhost' || h === '::1' || h.startsWith('127.');
}

function normalizeProxyType(rawType) {
    const t = String(rawType || '').trim().toLowerCase();
    if (!SUPPORTED_PROXY_TYPES.has(t)) return null;
    return t === 'socks5h' ? 'socks5' : t;
}

function formatHostForUrl(host) {
    return host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
}

function buildProxyLabel(source, proxy) {
    return `${source} (${proxy.type}://${formatHostForUrl(proxy.host)}:${proxy.port})`;
}

function parseProxyObject(proxyObj, source) {
    if (!proxyObj || typeof proxyObj !== 'object') return null;
    const type = normalizeProxyType(proxyObj.type);
    const host = stripBrackets(String(proxyObj.host || '').trim());
    const port = Number(proxyObj.port);
    if (!type || !host || !Number.isInteger(port) || port < 1 || port > 65535) {
        return null;
    }
    const username = typeof proxyObj.username === 'string' && proxyObj.username.length > 0
        ? proxyObj.username
        : '';
    const password = typeof proxyObj.password === 'string' ? proxyObj.password : '';
    const entry = { kind: 'proxy', type, host, port, username, password, source };
    entry.label = buildProxyLabel(source, entry);
    return entry;
}

function parseProxyUrl(rawValue, source) {
    if (typeof rawValue !== 'string') return null;
    const trimmed = rawValue.trim();
    if (!trimmed) return null;
    let parsed;
    try {
        parsed = new URL(trimmed.includes('://') ? trimmed : `http://${trimmed}`);
    } catch {
        return null;
    }
    const type = normalizeProxyType(parsed.protocol.replace(/:$/, ''));
    const host = stripBrackets(parsed.hostname || '');
    if (!type || !host) return null;
    const port = parsed.port ? Number(parsed.port) : DEFAULT_PROXY_PORTS[type];
    if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
    let username = '';
    let password = '';
    try {
        username = parsed.username ? decodeURIComponent(parsed.username) : '';
        password = parsed.password ? decodeURIComponent(parsed.password) : '';
    } catch {
        username = parsed.username || '';
        password = parsed.password || '';
    }
    const entry = { kind: 'proxy', type, host, port, username, password, source };
    entry.label = buildProxyLabel(source, entry);
    return entry;
}

function getEnvCaseInsensitive(envObj, targetKey) {
    if (!envObj || typeof envObj !== 'object') return '';
    const upper = targetKey.toUpperCase();
    if (typeof envObj[upper] === 'string' && envObj[upper].trim()) {
        return envObj[upper].trim();
    }
    for (const [k, v] of Object.entries(envObj)) {
        if (k.toUpperCase() === upper && typeof v === 'string' && v.trim()) {
            return v.trim();
        }
    }
    return '';
}

function normalizeMirrorBase(rawValue) {
    if (typeof rawValue !== 'string') return null;
    const trimmed = rawValue.trim();
    if (!trimmed) return null;
    const candidate = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed) ? trimmed : `https://${trimmed}`;
    try {
        const probe = new URL(candidate.replace('{url}', 'https://example.com/'));
        if (probe.protocol !== 'http:' && probe.protocol !== 'https:') return null;
        if (!probe.hostname) return null;
        return candidate;
    } catch {
        return null;
    }
}

function parseWindowsProxyServer(rawServer) {
    if (typeof rawServer !== 'string') return [];
    const trimmed = rawServer.trim();
    if (!trimmed) return [];
    const entries = [];
    if (trimmed.includes('=')) {
        const byScheme = Object.create(null);
        for (const part of trimmed.split(';')) {
            const eqIdx = part.indexOf('=');
            if (eqIdx === -1) continue;
            const k = part.slice(0, eqIdx).trim().toLowerCase();
            const v = part.slice(eqIdx + 1).trim();
            if (k && v && !byScheme[k]) byScheme[k] = v;
        }
        const ordered = [
            ['https', 'http://'],
            ['http', 'http://'],
            ['socks5', 'socks5://'],
            ['socks', 'socks5://']
        ];
        for (const [key, defaultPrefix] of ordered) {
            const rawVal = byScheme[key];
            if (!rawVal) continue;
            const candidate = rawVal.includes('://') ? rawVal : (defaultPrefix + rawVal);
            const parsed = parseProxyUrl(candidate, 'system_proxy');
            if (parsed) entries.push(parsed);
        }
        return entries;
    }
    const single = parseProxyUrl(trimmed, 'system_proxy');
    return single ? [single] : [];
}

function parseWindowsRegQuery(output) {
    if (typeof output !== 'string' || !output.trim()) return [];
    const enableMatch = output.match(/^\s*ProxyEnable\s+REG_DWORD\s+(0x[0-9a-f]+|\d+)\s*$/im);
    if (!enableMatch) return [];
    const rawEnable = enableMatch[1].toLowerCase();
    const enabled = rawEnable.startsWith('0x') ? parseInt(rawEnable, 16) : parseInt(rawEnable, 10);
    if (enabled !== 1) return [];
    const serverMatch = output.match(/^\s*ProxyServer\s+REG_(?:EXPAND_)?SZ\s+(.+?)\s*$/im);
    if (!serverMatch) return [];
    return parseWindowsProxyServer(serverMatch[1]);
}

function parseMacScutilProxy(output) {
    if (typeof output !== 'string' || !output.trim()) return [];
    const kv = Object.create(null);
    let depth = 0;
    for (const rawLine of output.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        if (line.endsWith('{')) { depth++; continue; }
        if (line === '}') { if (depth > 0) depth--; continue; }
        if (depth !== 1) continue;
        const sep = line.indexOf(':');
        if (sep === -1) continue;
        const k = line.slice(0, sep).trim();
        const v = line.slice(sep + 1).trim();
        if (k) kv[k] = v;
    }
    const entries = [];
    const pushIfEnabled = (enableKey, hostKey, portKey, type) => {
        if (kv[enableKey] !== '1') return;
        const host = stripBrackets(kv[hostKey] || '');
        const port = kv[portKey] ? Number(kv[portKey]) : DEFAULT_PROXY_PORTS[type];
        if (!host || !Number.isInteger(port) || port < 1 || port > 65535) return;
        const parsed = parseProxyObject({ type, host, port }, 'system_proxy');
        if (parsed) entries.push(parsed);
    };
    pushIfEnabled('HTTPSEnable', 'HTTPSProxy', 'HTTPSPort', 'http');
    pushIfEnabled('HTTPEnable', 'HTTPProxy', 'HTTPPort', 'http');
    pushIfEnabled('SOCKSEnable', 'SOCKSProxy', 'SOCKSPort', 'socks5');
    return entries;
}

function detectSystemProxies({
    platform = process.platform,
    execFileSyncFn = child_process.execFileSync
} = {}) {
    try {
        if (platform === 'win32') {
            const out = execFileSyncFn('reg', [
                'query',
                'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'
            ], {
                encoding: 'utf8',
                timeout: 1500,
                windowsHide: true,
                stdio: ['ignore', 'pipe', 'ignore']
            });
            return parseWindowsRegQuery(out);
        }
        if (platform === 'darwin') {
            const out = execFileSyncFn('scutil', ['--proxy'], {
                encoding: 'utf8',
                timeout: 1500,
                stdio: ['ignore', 'pipe', 'ignore']
            });
            return parseMacScutilProxy(out);
        }
    } catch {
        return [];
    }
    return [];
}

function resolveTransportChain({
    env,
    systemProxies,
    updateChannel = 'auto',
    updateMirrorUrl = '',
    updateProxyUrl = ''
} = {}) {
    const mode = typeof updateChannel === 'string' ? updateChannel.trim().toLowerCase() : 'auto';
    if (mode === 'direct') {
        return [{ kind: 'direct', label: 'direct (forced)' }];
    }
    if (mode === 'mirror') {
        const mirrorBase = normalizeMirrorBase(updateMirrorUrl);
        if (!mirrorBase) return [];
        return [{ kind: 'mirror', mirrorBase, label: `mirror (${mirrorBase})` }];
    }
    if (mode === 'proxy') {
        const customProxy = parseProxyUrl(updateProxyUrl, 'custom_proxy');
        if (!customProxy) return [];
        return [customProxy];
    }

    const chain = [];
    const seenProxies = new Set();
    const addProxy = (entry) => {
        if (!entry) return;
        const key = `${entry.type}|${entry.host.toLowerCase()}|${entry.port}|${entry.username}`;
        if (seenProxies.has(key)) return;
        seenProxies.add(key);
        chain.push(entry);
    };

    const envSource = env !== undefined ? env : process.env;
    for (const key of ['HTTPS_PROXY', 'HTTP_PROXY', 'ALL_PROXY']) {
        const raw = getEnvCaseInsensitive(envSource, key);
        if (raw) addProxy(parseProxyUrl(raw, `env:${key}`));
    }

    const sysList = systemProxies !== undefined ? systemProxies : detectSystemProxies();
    if (Array.isArray(sysList)) {
        for (const item of sysList) {
            if (typeof item === 'string') addProxy(parseProxyUrl(item, 'system_proxy'));
            else if (item && item.kind === 'proxy') addProxy(item);
            else if (item && typeof item === 'object') addProxy(parseProxyObject(item, 'system_proxy'));
        }
    }

    chain.push({ kind: 'direct', label: 'direct' });
    return chain;
}

function rewriteMirrorUrl(mirrorBase, targetUrl) {
    if (mirrorBase.includes('{url}')) {
        return mirrorBase.split('{url}').join(targetUrl);
    }
    return `${mirrorBase.replace(/\/+$/, '')}/${targetUrl}`;
}

function makeError(message, code, statusCode) {
    const err = new Error(message);
    if (code) err.code = code;
    if (statusCode) err.statusCode = statusCode;
    return err;
}

function getRemainingMs(deadlineAt, totalTimeoutMs) {
    const remaining = deadlineAt - Date.now();
    if (remaining <= 0) {
        throw makeError(`連線逾時 (${totalTimeoutMs}ms)`, 'ETIMEDOUT');
    }
    return remaining;
}

function createSocketReader(socket) {
    let buffer = Buffer.alloc(0);
    let closedErr = null;
    let waiter = null;

    const flushWaiter = () => {
        if (!waiter) return;
        if (waiter.mode === 'exact') {
            if (buffer.length >= waiter.length) {
                const chunk = buffer.subarray(0, waiter.length);
                buffer = buffer.subarray(waiter.length);
                const { resolve, timer } = waiter;
                waiter = null;
                clearTimeout(timer);
                resolve(chunk);
                return;
            }
        } else if (waiter.mode === 'until') {
            const idx = buffer.indexOf(waiter.delimiter);
            if (idx !== -1) {
                const end = idx + waiter.delimiter.length;
                const chunk = buffer.subarray(0, end);
                buffer = buffer.subarray(end);
                const { resolve, timer } = waiter;
                waiter = null;
                clearTimeout(timer);
                resolve(chunk);
                return;
            }
            if (buffer.length > waiter.maxBytes) {
                const { reject, timer } = waiter;
                waiter = null;
                clearTimeout(timer);
                reject(makeError(`代理回應標頭超過上限 (${waiter.maxBytes} 位元組)`, 'EPROTO'));
                return;
            }
        }
        if (closedErr) {
            const { reject, timer } = waiter;
            waiter = null;
            clearTimeout(timer);
            reject(closedErr);
        }
    };

    const onData = (chunk) => {
        buffer = buffer.length === 0 ? chunk : Buffer.concat([buffer, chunk]);
        flushWaiter();
    };
    const onError = (err) => { if (!closedErr) closedErr = err; flushWaiter(); };
    const onEnd = () => { if (!closedErr) closedErr = makeError('代理連線在交握完成前關閉', 'ECONNRESET'); flushWaiter(); };
    const onClose = () => { if (!closedErr) closedErr = makeError('代理連線已關閉', 'ECONNRESET'); flushWaiter(); };

    socket.on('data', onData);
    socket.on('error', onError);
    socket.on('end', onEnd);
    socket.on('close', onClose);

    const readExact = (length, deadlineAt, totalTimeoutMs) => new Promise((resolve, reject) => {
        let remaining;
        try { remaining = getRemainingMs(deadlineAt, totalTimeoutMs); } catch (err) { reject(err); return; }
        if (buffer.length >= length) {
            const chunk = buffer.subarray(0, length);
            buffer = buffer.subarray(length);
            resolve(chunk);
            return;
        }
        if (closedErr) { reject(closedErr); return; }
        const timer = setTimeout(() => {
            if (waiter) { waiter = null; reject(makeError(`連線逾時 (${totalTimeoutMs}ms)`, 'ETIMEDOUT')); }
        }, remaining);
        waiter = { mode: 'exact', length, resolve, reject, timer };
    });

    const readUntil = (delimiter, maxBytes, deadlineAt, totalTimeoutMs) => new Promise((resolve, reject) => {
        let remaining;
        try { remaining = getRemainingMs(deadlineAt, totalTimeoutMs); } catch (err) { reject(err); return; }
        const idx = buffer.indexOf(delimiter);
        if (idx !== -1) {
            const end = idx + delimiter.length;
            const chunk = buffer.subarray(0, end);
            buffer = buffer.subarray(end);
            resolve(chunk);
            return;
        }
        if (buffer.length > maxBytes) { reject(makeError(`代理回應標頭超過上限 (${maxBytes} 位元組)`, 'EPROTO')); return; }
        if (closedErr) { reject(closedErr); return; }
        const timer = setTimeout(() => {
            if (waiter) { waiter = null; reject(makeError(`連線逾時 (${totalTimeoutMs}ms)`, 'ETIMEDOUT')); }
        }, remaining);
        waiter = { mode: 'until', delimiter, maxBytes, resolve, reject, timer };
    });

    const detach = () => {
        if (waiter) { clearTimeout(waiter.timer); waiter = null; }
        socket.removeListener('data', onData);
        socket.removeListener('error', onError);
        socket.removeListener('end', onEnd);
        socket.removeListener('close', onClose);
        if (buffer.length > 0 && !socket.destroyed) {
            const leftover = buffer;
            buffer = Buffer.alloc(0);
            socket.unshift(leftover);
        }
    };

    return { readExact, readUntil, detach };
}

function connectTcp({ host, port, deadlineAt, totalTimeoutMs, localProxyTimeoutMs, isLocalProxy }) {
    return new Promise((resolve, reject) => {
        let remaining;
        try { remaining = getRemainingMs(deadlineAt, totalTimeoutMs); } catch (err) { reject(err); return; }
        const connectBudget = isLocalProxy ? Math.min(remaining, localProxyTimeoutMs) : remaining;
        const socket = net.connect({ host, port });
        let settled = false;

        const finish = (err) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            socket.removeListener('connect', onConnect);
            socket.removeListener('error', onError);
            if (err) { socket.destroy(); reject(err); }
            else { resolve(socket); }
        };

        const onConnect = () => finish(null);
        const onError = (err) => {
            if (isLocalProxy && err && err.code === 'ECONNREFUSED') {
                finish(makeError(`本機代理 ${formatHostForUrl(host)}:${port} 未執行`, 'ECONNREFUSED'));
                return;
            }
            finish(makeError(
                `連線 ${formatHostForUrl(host)}:${port} 失敗: ${(err && (err.code || err.message)) || '未知錯誤'}`,
                err && err.code
            ));
        };

        const timer = setTimeout(() => {
            if (isLocalProxy && connectBudget <= localProxyTimeoutMs) {
                finish(makeError(`本機代理 ${formatHostForUrl(host)}:${port} 未執行`, 'ECONNREFUSED'));
            } else {
                finish(makeError(`連線逾時 (${totalTimeoutMs}ms)`, 'ETIMEDOUT'));
            }
        }, connectBudget);

        socket.once('connect', onConnect);
        socket.once('error', onError);
    });
}

function upgradeToTls(socket, servername, deadlineAt, totalTimeoutMs, tlsOptions) {
    return new Promise((resolve, reject) => {
        let remaining;
        try { remaining = getRemainingMs(deadlineAt, totalTimeoutMs); } catch (err) { socket.destroy(); reject(err); return; }
        const tlsOpts = Object.assign({}, tlsOptions || {}, { socket });
        if (servername && net.isIP(servername) === 0) tlsOpts.servername = servername;
        const tlsSocket = tls.connect(tlsOpts);
        let settled = false;

        const finish = (err) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            tlsSocket.removeListener('secureConnect', onSecure);
            tlsSocket.removeListener('error', onError);
            if (err) { tlsSocket.destroy(); reject(err); }
            else { resolve(tlsSocket); }
        };

        const onSecure = () => finish(null);
        const onError = (err) => finish(makeError(
            `TLS 交握失敗 (${servername}): ${(err && (err.code || err.message)) || '未知錯誤'}`,
            err && err.code
        ));
        const timer = setTimeout(() => {
            finish(makeError(`連線逾時 (${totalTimeoutMs}ms)`, 'ETIMEDOUT'));
        }, remaining);

        tlsSocket.once('secureConnect', onSecure);
        tlsSocket.once('error', onError);
    });
}

async function openSocks5Tunnel(proxy, targetHost, targetPort, deadlineAt, opts) {
    const cleanHost = stripBrackets(targetHost);
    const hostBuf = Buffer.from(cleanHost, 'utf8');
    if (hostBuf.length === 0 || hostBuf.length > 255) {
        throw makeError(`無效的目標網域: ${targetHost}`, 'EINVAL');
    }

    const socket = await connectTcp({
        host: proxy.host,
        port: proxy.port,
        deadlineAt,
        totalTimeoutMs: opts.timeoutMs,
        localProxyTimeoutMs: opts.localProxyTimeoutMs,
        isLocalProxy: isLocalHost(proxy.host)
    });
    const reader = createSocketReader(socket);

    try {
        const hasAuth = Boolean(proxy.username);
        socket.write(hasAuth ? Buffer.from([0x05, 0x02, 0x00, 0x02]) : Buffer.from([0x05, 0x01, 0x00]));

        const greetResp = await reader.readExact(2, deadlineAt, opts.timeoutMs);
        if (greetResp[0] !== 0x05) throw makeError(`SOCKS5 協定版本異常: 0x${greetResp[0].toString(16)}`, 'EPROTO');
        const chosenMethod = greetResp[1];
        if (chosenMethod === 0xFF) throw makeError('SOCKS5 代理拒絕所有驗證方式', 'EACCES');
        if (chosenMethod === 0x02) {
            if (!hasAuth) throw makeError('SOCKS5 代理需要帳號密碼驗證', 'EACCES');
            const userBuf = Buffer.from(proxy.username, 'utf8');
            const passBuf = Buffer.from(proxy.password || '', 'utf8');
            if (userBuf.length > 255 || passBuf.length > 255) throw makeError('SOCKS5 帳號或密碼超過 255 位元組', 'EINVAL');
            socket.write(Buffer.concat([Buffer.from([0x01, userBuf.length]), userBuf, Buffer.from([passBuf.length]), passBuf]));
            const authResp = await reader.readExact(2, deadlineAt, opts.timeoutMs);
            if (authResp[1] !== 0x00) throw makeError(`SOCKS5 帳號密碼驗證失敗 (status=0x${authResp[1].toString(16)})`, 'EACCES');
        } else if (chosenMethod !== 0x00) {
            throw makeError(`SOCKS5 代理回傳不支援的驗證方式: 0x${chosenMethod.toString(16)}`, 'EPROTO');
        }

        const connectReq = Buffer.alloc(7 + hostBuf.length);
        connectReq[0] = 0x05;
        connectReq[1] = 0x01;
        connectReq[2] = 0x00;
        connectReq[3] = 0x03;
        connectReq[4] = hostBuf.length;
        hostBuf.copy(connectReq, 5);
        connectReq.writeUInt16BE(targetPort, 5 + hostBuf.length);
        socket.write(connectReq);

        const head = await reader.readExact(4, deadlineAt, opts.timeoutMs);
        if (head[0] !== 0x05) throw makeError(`SOCKS5 CONNECT 回應版本異常: 0x${head[0].toString(16)}`, 'EPROTO');
        if (head[1] !== 0x00) {
            const detail = SOCKS5_REPLY_MESSAGES[head[1]] || `錯誤碼 0x${head[1].toString(16)}`;
            throw makeError(`SOCKS5 CONNECT 失敗: ${detail}`, 'ECONNREFUSED');
        }

        const atyp = head[3];
        if (atyp === 0x01) await reader.readExact(6, deadlineAt, opts.timeoutMs);
        else if (atyp === 0x03) {
            const lenBuf = await reader.readExact(1, deadlineAt, opts.timeoutMs);
            await reader.readExact(lenBuf[0] + 2, deadlineAt, opts.timeoutMs);
        } else if (atyp === 0x04) await reader.readExact(18, deadlineAt, opts.timeoutMs);
        else throw makeError(`SOCKS5 CONNECT 回應位址類型異常: 0x${atyp.toString(16)}`, 'EPROTO');

        reader.detach();
        return socket;
    } catch (err) {
        reader.detach();
        socket.destroy();
        throw err;
    }
}

function buildProxyAuthHeader(proxy) {
    if (!proxy.username) return null;
    const token = Buffer.from(`${proxy.username}:${proxy.password || ''}`, 'utf8').toString('base64');
    return `Basic ${token}`;
}

async function openHttpConnectTunnel(proxy, targetHost, targetPort, deadlineAt, opts) {
    let socket = await connectTcp({
        host: proxy.host,
        port: proxy.port,
        deadlineAt,
        totalTimeoutMs: opts.timeoutMs,
        localProxyTimeoutMs: opts.localProxyTimeoutMs,
        isLocalProxy: isLocalHost(proxy.host)
    });
    if (proxy.type === 'https') {
        socket = await upgradeToTls(socket, proxy.host, deadlineAt, opts.timeoutMs, opts.proxyTlsOptions);
    }

    const reader = createSocketReader(socket);
    try {
        const authority = `${formatHostForUrl(stripBrackets(targetHost))}:${targetPort}`;
        const lines = [`CONNECT ${authority} HTTP/1.1`, `Host: ${authority}`, 'Proxy-Connection: Keep-Alive'];
        const auth = buildProxyAuthHeader(proxy);
        if (auth) lines.push(`Proxy-Authorization: ${auth}`);
        socket.write(`${lines.join('\r\n')}\r\n\r\n`);

        const headerBuf = await reader.readUntil(Buffer.from('\r\n\r\n'), 16384, deadlineAt, opts.timeoutMs);
        const statusLine = headerBuf.toString('latin1').split('\r\n')[0] || '';
        const match = /^HTTP\/\d\.\d\s+(\d{3})/.exec(statusLine);
        if (!match) throw makeError(`HTTP CONNECT 回應異常: ${statusLine}`, 'EPROTO');
        const code = Number(match[1]);
        if (code !== 200) throw makeError(`HTTP CONNECT 隧道建立失敗: HTTP ${code}`, 'ECONNREFUSED', code);

        reader.detach();
        return socket;
    } catch (err) {
        reader.detach();
        socket.destroy();
        throw err;
    }
}

async function performSingleHop(urlObj, transport, opts, deadlineAt) {
    const isHttps = urlObj.protocol === 'https:';
    const targetHost = stripBrackets(urlObj.hostname);
    const targetPort = urlObj.port ? Number(urlObj.port) : (isHttps ? 443 : 80);
    const reqPath = `${urlObj.pathname || '/'}${urlObj.search || ''}`;

    const headers = Object.assign({
        Host: urlObj.host,
        'User-Agent': 'antigravity-zh-tw-updater',
        Accept: '*/*',
        Connection: 'close'
    }, opts.headers || {});

    let reqModule = isHttps ? https : http;
    let requestOptions = {
        hostname: targetHost,
        port: targetPort,
        path: reqPath,
        method: 'GET',
        headers,
        agent: false
    };
    let prebuiltSocket = null;

    if (transport.kind === 'proxy') {
        if (transport.type === 'socks5') {
            const rawSocket = await openSocks5Tunnel(transport, targetHost, targetPort, deadlineAt, opts);
            prebuiltSocket = isHttps
                ? await upgradeToTls(rawSocket, targetHost, deadlineAt, opts.timeoutMs, opts.tlsOptions)
                : rawSocket;
            requestOptions.agent = null;
            requestOptions.createConnection = () => prebuiltSocket;
        } else if (isHttps) {
            const rawSocket = await openHttpConnectTunnel(transport, targetHost, targetPort, deadlineAt, opts);
            prebuiltSocket = await upgradeToTls(rawSocket, targetHost, deadlineAt, opts.timeoutMs, opts.tlsOptions);
            requestOptions.agent = null;
            requestOptions.createConnection = () => prebuiltSocket;
        } else {
            let proxySocket = await connectTcp({
                host: transport.host,
                port: transport.port,
                deadlineAt,
                totalTimeoutMs: opts.timeoutMs,
                localProxyTimeoutMs: opts.localProxyTimeoutMs,
                isLocalProxy: isLocalHost(transport.host)
            });
            if (transport.type === 'https') {
                proxySocket = await upgradeToTls(proxySocket, transport.host, deadlineAt, opts.timeoutMs, opts.proxyTlsOptions);
            }
            prebuiltSocket = proxySocket;
            reqModule = http;
            const auth = buildProxyAuthHeader(transport);
            const fwdHeaders = Object.assign({}, headers, { Host: urlObj.host });
            if (auth) fwdHeaders['Proxy-Authorization'] = auth;
            requestOptions = {
                hostname: transport.host,
                port: transport.port,
                path: urlObj.href,
                method: 'GET',
                headers: fwdHeaders,
                agent: null,
                createConnection: () => prebuiltSocket
            };
        }
    } else if (isHttps && opts.tlsOptions) {
        Object.assign(requestOptions, opts.tlsOptions);
    }

    return new Promise((resolve, reject) => {
        let remaining;
        try { remaining = getRemainingMs(deadlineAt, opts.timeoutMs); } catch (err) {
            if (prebuiltSocket && !prebuiltSocket.destroyed) prebuiltSocket.destroy();
            reject(err);
            return;
        }

        let settled = false;
        let req;
        let activeRes = null;

        const finish = (err, result) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            if (err) {
                if (activeRes) activeRes.destroy();
                if (req) req.destroy();
                if (prebuiltSocket && !prebuiltSocket.destroyed) prebuiltSocket.destroy();
                reject(err);
            } else {
                resolve(result);
            }
        };

        const timer = setTimeout(() => {
            finish(makeError(`連線逾時 (${opts.timeoutMs}ms)`, 'ETIMEDOUT'));
        }, remaining);

        try {
            req = reqModule.request(requestOptions, (res) => {
                activeRes = res;
                const statusCode = res.statusCode || 0;
                const location = res.headers && typeof res.headers.location === 'string' ? res.headers.location : null;

                if (REDIRECT_CODES.has(statusCode)) {
                    res.on('error', () => {});
                    res.resume();
                    finish(null, { statusCode, location, buffer: null });
                    return;
                }

                const chunks = [];
                let totalBytes = 0;
                res.on('data', (chunk) => {
                    totalBytes += chunk.length;
                    if (totalBytes > opts.maxBytes) {
                        finish(makeError(`回應大小超過上限 (${opts.maxBytes} 位元組)`, 'EMSGSIZE', statusCode));
                        return;
                    }
                    chunks.push(chunk);
                });
                res.on('end', () => finish(null, { statusCode, location, buffer: Buffer.concat(chunks, totalBytes) }));
                res.on('error', (err) => finish(makeError(`讀取回應失敗: ${(err && err.message) || '未知錯誤'}`, err && err.code, statusCode)));
            });
        } catch (err) {
            finish(makeError(`發起連線失敗: ${(err && err.message) || '未知錯誤'}`, err && err.code));
            return;
        }

        req.on('error', (err) => finish(makeError(`網路連線失敗: ${(err && (err.code || err.message)) || '未知錯誤'}`, err && err.code)));
        req.end();
    });
}

async function fetchViaTransport(initialUrl, transport, opts) {
    const deadlineAt = Date.now() + opts.timeoutMs;
    let currentUrl = transport.kind === 'mirror' ? rewriteMirrorUrl(transport.mirrorBase, initialUrl) : initialUrl;

    for (let hop = 0; hop <= opts.maxRedirects; hop += 1) {
        let urlObj;
        try { urlObj = new URL(currentUrl); } catch {
            throw makeError(`無效的重新導向位址: ${currentUrl}`, 'EINVAL');
        }
        if (urlObj.protocol !== 'http:' && urlObj.protocol !== 'https:') {
            throw makeError(`不支援的協定: ${urlObj.protocol}`, 'EINVAL');
        }

        const res = await performSingleHop(urlObj, transport, opts, deadlineAt);
        if (REDIRECT_CODES.has(res.statusCode)) {
            if (hop >= opts.maxRedirects) throw makeError(`重新導向次數超過上限 (${opts.maxRedirects})`, 'ELOOP', res.statusCode);
            if (!res.location) throw makeError(`HTTP ${res.statusCode} 重新導向缺少 Location 標頭`, 'EPROTO', res.statusCode);
            currentUrl = new URL(res.location, currentUrl).href;
            continue;
        }

        if (res.statusCode < 200 || res.statusCode >= 300) {
            throw makeError(`HTTP ${res.statusCode}`, 'EHTTP', res.statusCode);
        }

        return { buffer: res.buffer, statusCode: res.statusCode, finalUrl: currentUrl };
    }

    throw makeError(`重新導向次數超過上限 (${opts.maxRedirects})`, 'ELOOP');
}

async function fetchBufferWithCascade(targetUrl, options = {}) {
    let parsedUrl;
    try { parsedUrl = new URL(String(targetUrl || '')); } catch {
        return { ok: false, buffer: null, statusCode: 0, transportLabel: null, error: `無效的請求網址: ${targetUrl}`, attempts: [] };
    }
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
        return { ok: false, buffer: null, statusCode: 0, transportLabel: null, error: `不支援的請求協定: ${parsedUrl.protocol}`, attempts: [] };
    }

    const opts = {
        timeoutMs: Number.isFinite(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : DEFAULT_TIMEOUT_MS,
        localProxyTimeoutMs: Number.isFinite(options.localProxyTimeoutMs) && options.localProxyTimeoutMs > 0 ? options.localProxyTimeoutMs : DEFAULT_LOCAL_PROXY_TIMEOUT_MS,
        maxRedirects: Number.isInteger(options.maxRedirects) && options.maxRedirects >= 0 ? options.maxRedirects : DEFAULT_MAX_REDIRECTS,
        maxBytes: Number.isFinite(options.maxBytes) && options.maxBytes > 0 ? options.maxBytes : DEFAULT_MAX_BYTES,
        headers: options.headers || null,
        tlsOptions: options.tlsOptions || null,
        proxyTlsOptions: options.proxyTlsOptions || null
    };

    const rawChain = Array.isArray(options.transports)
        ? options.transports
        : resolveTransportChain({
            env: options.env,
            systemProxies: options.systemProxies,
            updateChannel: options.updateChannel,
            updateMirrorUrl: options.updateMirrorUrl,
            updateProxyUrl: options.updateProxyUrl
        });
    const chain = options.allowMirrors === false
        ? rawChain.filter((item) => item && item.kind !== 'mirror')
        : rawChain;

    const attempts = [];
    let lastStatusCode = 0;

    for (const transport of chain) {
        if (!transport || !transport.kind) continue;
        const label = transport.label || transport.kind;
        const startedAt = Date.now();
        try {
            const result = await fetchViaTransport(parsedUrl.href, transport, opts);
            attempts.push({ transport: label, ok: true, statusCode: result.statusCode, durationMs: Date.now() - startedAt });
            return { ok: true, buffer: result.buffer, statusCode: result.statusCode, finalUrl: result.finalUrl, transportLabel: label, attempts };
        } catch (err) {
            const statusCode = (err && err.statusCode) || 0;
            if (statusCode) lastStatusCode = statusCode;
            attempts.push({ transport: label, ok: false, statusCode: statusCode || undefined, durationMs: Date.now() - startedAt, error: (err && err.message) || String(err) });
            if (statusCode === 404 && transport.kind !== 'mirror') break;
        }
    }

    const summary = attempts.length > 0
        ? attempts.map((a) => `[${a.transport}] ${a.error}`).join('；')
        : '未設定任何可用的網路通道';

    return { ok: false, buffer: null, statusCode: lastStatusCode, transportLabel: null, error: summary, attempts };
}

module.exports = {
    DEFAULT_TIMEOUT_MS,
    DEFAULT_LOCAL_PROXY_TIMEOUT_MS,
    DEFAULT_MAX_REDIRECTS,
    normalizeMirrorBase,
    parseProxyUrl,
    parseWindowsProxyServer,
    parseWindowsRegQuery,
    parseMacScutilProxy,
    detectSystemProxies,
    resolveTransportChain,
    rewriteMirrorUrl,
    fetchBufferWithCascade
};
