const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

// ============================================================================
// KONFIGURASI KEAMANAN & SCOPE (v0.1.0)
// ============================================================================
const VERSION = '0.2.0';
const HOST = '127.0.0.1';
const START_PORT = Number(process.env.BRIDGE_PORT || 3333);
const PORT_FALLBACK_MAX = Number(process.env.BRIDGE_PORT_MAX || 3345);
const API_TOKEN = process.env.BRIDGE_TOKEN || 'lokal-bridge-token-aman';

const cliTarget = process.argv[2];
if (!cliTarget) {
    console.error('ERROR: Tentukan path folder target yang diizinkan.');
    console.error('Contoh: node server.js ~/Desktop/projek-kasir');
    process.exit(1);
}

const PROJECT_ROOT = path.resolve(cliTarget);
const PROJECT_NAME = path.basename(PROJECT_ROOT) || 'project';
const PATH_HASH = crypto.createHash('sha256').update(PROJECT_ROOT).digest('hex').slice(0, 8);
const PROJECT_ID = `${PROJECT_NAME}#${PATH_HASH}`;
const BACKUP_KEY = `${PROJECT_NAME}_${PATH_HASH}`.replace(/[^a-zA-Z0-9._#-]/g, '_');
const BACKUP_ROOT = path.resolve(os.homedir(), '.ai-bridge-backups', BACKUP_KEY);

const IGNORED_DIRS = new Set(['node_modules', '.git', '.next', 'dist', 'build', '.cache', '__pycache__']);
const IGNORED_FILES = new Set(['.env', '.env.local', '.env.production']);

let activePort = null;

// ============================================================================
// UTILITAS KEAMANAN & BACKUP
// ============================================================================
function resolveSafePath(targetPath) {
    if (!targetPath || typeof targetPath !== 'string') {
        throw new Error('Path file tidak valid.');
    }
    const cleanRel = targetPath.replace(/^[/\\]+/, '');
    const resolved = path.resolve(PROJECT_ROOT, cleanRel);
    const rootWithSep = PROJECT_ROOT.endsWith(path.sep) ? PROJECT_ROOT : PROJECT_ROOT + path.sep;

    if (resolved !== PROJECT_ROOT && !resolved.startsWith(rootWithSep)) {
        throw new Error('AKSES DITOLAK: Path berada di luar folder projek yang diizinkan.');
    }

    const baseName = path.basename(resolved);
    if (IGNORED_FILES.has(baseName)) {
        throw new Error(`AKSES DITOLAK: File sensitif (${baseName}) diblokir.`);
    }

    return resolved;
}

function backupFileIfExists(absFilePath) {
    if (!fs.existsSync(absFilePath)) return null;
    const stat = fs.statSync(absFilePath);
    if (!stat.isFile()) return null;

    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const relPath = path.relative(PROJECT_ROOT, absFilePath);
    const backupTarget = path.join(BACKUP_ROOT, timestamp, relPath);

    fs.mkdirSync(path.dirname(backupTarget), { recursive: true });
    fs.copyFileSync(absFilePath, backupTarget);
    return backupTarget;
}

function applyPatchesAtomically(originalContent, patches) {
    if (!Array.isArray(patches) || patches.length === 0) {
        throw new Error('Properti "patches" harus berupa array non-kosong.');
    }

    let working = originalContent;
    const summary = [];

    for (let i = 0; i < patches.length; i++) {
        const item = patches[i];
        if (!item || typeof item !== 'object') {
            throw new Error(`Patch ke-${i + 1} tidak valid.`);
        }
        if (typeof item.search !== 'string' || item.search.length === 0) {
            throw new Error(`Patch ke-${i + 1} memerlukan "search" berupa string non-kosong.`);
        }
        if (typeof item.replace !== 'string') {
            throw new Error(`Patch ke-${i + 1} memerlukan "replace" berupa string.`);
        }

        const firstIdx = working.indexOf(item.search);
        if (firstIdx === -1) {
            throw new Error(`Patch ke-${i + 1} gagal: blok "search" tidak ditemukan (0 kecocokan).`);
        }
        const secondIdx = working.indexOf(item.search, firstIdx + item.search.length);
        if (secondIdx !== -1) {
            throw new Error(`Patch ke-${i + 1} gagal: blok "search" muncul lebih dari 1 kali (>1 kecocokan).`);
        }

        working = working.slice(0, firstIdx) + item.replace + working.slice(firstIdx + item.search.length);
        summary.push({
            index: i + 1,
            matches: 1,
            replacedChars: item.replace.length
        });
    }

    return { nextContent: working, summary };
}

function listFilesRecursive(dir, baseDir = dir) {
    let entries = [];
    const items = fs.readdirSync(dir, { withFileTypes: true });

    for (const item of items) {
        if (IGNORED_DIRS.has(item.name)) continue;
        if (IGNORED_FILES.has(item.name)) continue;

        const fullPath = path.join(dir, item.name);
        const relPath = path.relative(baseDir, fullPath).replace(/\\/g, '/');

        if (item.isDirectory()) {
            entries.push(relPath + '/');
            entries = entries.concat(listFilesRecursive(fullPath, baseDir));
        } else if (item.isFile()) {
            entries.push(relPath);
        }
    }
    return entries;
}

function hasGitRepo() {
    return fs.existsSync(path.join(PROJECT_ROOT, '.git'));
}

function resolveSafeBackupPath(timestamp, relFilepath) {
    if (!fs.existsSync(BACKUP_ROOT)) {
        throw new Error('Belum ada direktori backup untuk projek ini.');
    }
    const backupRootWithSep = BACKUP_ROOT.endsWith(path.sep) ? BACKUP_ROOT : BACKUP_ROOT + path.sep;

    const snapshots = fs.readdirSync(BACKUP_ROOT, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
        .sort()
        .reverse();

    if (snapshots.length === 0) {
        throw new Error('Tidak ada snapshot backup yang tersedia untuk projek ini.');
    }

    const cleanRel = String(relFilepath || '').replace(/^[/\\]+/, '');
    if (!cleanRel) {
        throw new Error('Properti "filepath" diperlukan untuk operasi backup/restore.');
    }

    const candidateTimestamps = timestamp ? [String(timestamp)] : snapshots;
    for (const ts of candidateTimestamps) {
        if (!/^[a-zA-Z0-9._-]+$/.test(ts)) {
            throw new Error('Format timestamp backup tidak valid.');
        }
        const candidate = path.resolve(BACKUP_ROOT, ts, cleanRel);
        if (!candidate.startsWith(backupRootWithSep)) {
            throw new Error('AKSES DITOLAK: Path backup berada di luar scope backup projek.');
        }
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
            return { backupFilePath: candidate, timestamp: ts, relPath: cleanRel };
        }
    }

    throw new Error(`File backup tidak ditemukan untuk "${cleanRel}"${timestamp ? ` pada snapshot ${timestamp}` : ''}.`);
}

function listProjectBackups(filterFilepath) {
    if (!fs.existsSync(BACKUP_ROOT)) {
        return [];
    }
    const backupRootWithSep = BACKUP_ROOT.endsWith(path.sep) ? BACKUP_ROOT : BACKUP_ROOT + path.sep;
    const normalizedFilter = filterFilepath
        ? String(filterFilepath).replace(/^[/\\]+/, '').replace(/\\/g, '/')
        : null;

    const snapshots = fs.readdirSync(BACKUP_ROOT, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
        .sort()
        .reverse();

    const entries = [];
    for (const ts of snapshots) {
        const snapDir = path.resolve(BACKUP_ROOT, ts);
        if (!snapDir.startsWith(backupRootWithSep)) continue;

        const walk = (currDir) => {
            for (const item of fs.readdirSync(currDir, { withFileTypes: true })) {
                const full = path.join(currDir, item.name);
                if (!full.startsWith(backupRootWithSep)) continue;
                if (item.isDirectory()) {
                    walk(full);
                } else if (item.isFile()) {
                    const rel = path.relative(snapDir, full).replace(/\\/g, '/');
                    if (!normalizedFilter || rel === normalizedFilter) {
                        const st = fs.statSync(full);
                        entries.push({
                            timestamp: ts,
                            filepath: rel,
                            sizeBytes: st.size
                        });
                    }
                }
            }
        };
        walk(snapDir);
    }
    return entries;
}

function __noopClosedBrace() {
}

// ============================================================================
// HTTP SERVER
// ============================================================================
const server = http.createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

    if (req.method === 'OPTIONS') {
        res.writeHead(204);
        return res.end();
    }

    if (req.method === 'GET' && req.url === '/status') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({
            status: 'ok',
            version: VERSION,
            port: activePort,
            projectId: PROJECT_ID,
            projectRoot: PROJECT_ROOT,
            projectName: PROJECT_NAME,
            hasGit: hasGitRepo(),
            backupRoot: BACKUP_ROOT
        }));
    }

    if (req.method !== 'POST') {
        res.writeHead(405, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'Method not allowed' }));
    }

    if (req.headers['authorization'] !== `Bearer ${API_TOKEN}`) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'Unauthorized token' }));
    }

    let rawBody = '';
    req.on('data', chunk => {
        rawBody += chunk.toString('utf-8');
    });

    req.on('end', () => {
        try {
            const payload = JSON.parse(rawBody);
            const { action, filepath, content, patches, startLine, limit } = payload;
            let result;

            switch (action) {
                case 'get_info': {
                    result = {
                        version: VERSION,
                        port: activePort,
                        projectId: PROJECT_ID,
                        projectName: PROJECT_NAME,
                        hasGit: hasGitRepo(),
                        backupDir: BACKUP_ROOT
                    };
                    break;
                }

                case 'list_files': {
                    if (!fs.existsSync(PROJECT_ROOT)) {
                        fs.mkdirSync(PROJECT_ROOT, { recursive: true });
                    }
                    result = {
                        projectId: PROJECT_ID,
                        projectName: PROJECT_NAME,
                        hasGit: hasGitRepo(),
                        files: listFilesRecursive(PROJECT_ROOT)
                    };
                    break;
                }

                case 'read_file': {
                    const absRead = resolveSafePath(filepath);
                    if (!fs.existsSync(absRead)) {
                        throw new Error(`File tidak ditemukan: ${filepath}`);
                    }
                    const stat = fs.statSync(absRead);
                    if (stat.size > 512 * 1024) {
                        throw new Error(`File terlalu besar (${stat.size} bytes) untuk dibaca sekaligus.`);
                    }
                    const rawContent = fs.readFileSync(absRead, 'utf-8');
                    const allLines = rawContent.split(/\r?\n/);
                    const totalLines = allLines.length;

                    const hasRange = startLine !== undefined || limit !== undefined;
                    if (hasRange) {
                        const safeStart = Math.max(1, Number(startLine) || 1);
                        const safeLimit = Math.min(1000, Math.max(1, Number(limit) || 250));
                        const startIdx = safeStart - 1;
                        const endIdx = Math.min(totalLines, startIdx + safeLimit);
                        const slicedLines = allLines.slice(startIdx, endIdx);

                        result = {
                            projectId: PROJECT_ID,
                            filepath,
                            startLine: safeStart,
                            endLine: endIdx,
                            totalLines,
                            hasMore: endIdx < totalLines,
                            content: slicedLines.join('\n')
                        };
                    } else {
                        result = {
                            projectId: PROJECT_ID,
                            filepath,
                            totalLines,
                            content: rawContent
                        };
                    }
                    break;
                }

                case 'write_file': {
                    if (typeof content !== 'string') {
                        throw new Error('Properti "content" harus berupa string.');
                    }
                    const absWrite = resolveSafePath(filepath);
                    const existed = fs.existsSync(absWrite);
                    const backupPath = existed ? backupFileIfExists(absWrite) : null;

                    fs.mkdirSync(path.dirname(absWrite), { recursive: true });
                    fs.writeFileSync(absWrite, content, 'utf-8');

                    result = {
                        projectId: PROJECT_ID,
                        filepath,
                        mode: existed ? 'updated' : 'created',
                        backupSavedTo: backupPath
                    };
                    break;
                }

                case 'patch_file': {
                    const absPatch = resolveSafePath(filepath);
                    if (!fs.existsSync(absPatch)) {
                        throw new Error(`File tidak ditemukan untuk di-patch: ${filepath}`);
                    }
                    const stat = fs.statSync(absPatch);
                    if (!stat.isFile()) {
                        throw new Error(`Target bukan file: ${filepath}`);
                    }
                    const currentContent = fs.readFileSync(absPatch, 'utf-8');
                    const { nextContent, summary } = applyPatchesAtomically(currentContent, patches);
                    const backupPath = backupFileIfExists(absPatch);

                    fs.writeFileSync(absPatch, nextContent, 'utf-8');

                    result = {
                        projectId: PROJECT_ID,
                        filepath,
                        appliedPatches: summary.length,
                        patchesSummary: summary,
                        backupSavedTo: backupPath
                    };
                    break;
                }

                case 'delete_file': {
                    if (payload.confirmed !== true) {
                        throw new Error('Operasi delete_file memerlukan konfirmasi eksplisit (confirmed: true).');
                    }
                    const absDel = resolveSafePath(filepath);
                    if (!fs.existsSync(absDel)) {
                        throw new Error(`File tidak ditemukan untuk dihapus: ${filepath}`);
                    }
                    const backupPath = backupFileIfExists(absDel);
                    fs.unlinkSync(absDel);

                    result = {
                        projectId: PROJECT_ID,
                        filepath,
                        deleted: true,
                        backupSavedTo: backupPath
                    };
                    break;
                }

                case 'list_backups': {
                    const backups = listProjectBackups(filepath);
                    result = {
                        projectId: PROJECT_ID,
                        backupRoot: BACKUP_ROOT,
                        count: backups.length,
                        backups
                    };
                    break;
                }

                case 'restore_backup': {
                    if (payload.confirmed !== true) {
                        throw new Error('Operasi restore_backup memerlukan konfirmasi eksplisit (confirmed: true).');
                    }
                    const absTarget = resolveSafePath(filepath);
                    const { backupFilePath, timestamp: usedTs, relPath } = resolveSafeBackupPath(payload.timestamp, filepath);
                    const preRestoreBackup = fs.existsSync(absTarget) ? backupFileIfExists(absTarget) : null;

                    fs.mkdirSync(path.dirname(absTarget), { recursive: true });
                    fs.copyFileSync(backupFilePath, absTarget);

                    result = {
                        projectId: PROJECT_ID,
                        filepath: relPath,
                        restoredFrom: backupFilePath,
                        snapshotTimestamp: usedTs,
                        previousStateBackup: preRestoreBackup
                    };
                    break;
                }

                default:
                    throw new Error(`Action tidak didukung: ${action}`);
            }

            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ status: 'ok', result }));
        } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ status: 'error', error: err.message }));
        }
    });
});

// ============================================================================
// START SERVER WITH AUTO-FALLBACK PORT
// ============================================================================
function startServer(portToTry) {
    if (Number.isNaN(START_PORT) || START_PORT < 1024 || START_PORT > 65535) {
        console.error(`ERROR: Port awal tidak valid (${START_PORT}).`);
        process.exit(1);
    }

    if (portToTry > PORT_FALLBACK_MAX) {
        console.error(`ERROR: Tidak ada port kosong pada rentang ${START_PORT}–${PORT_FALLBACK_MAX}.`);
        process.exit(1);
    }

    const onError = (err) => {
        server.off('listening', onListening);
        if (err.code === 'EADDRINUSE') {
            console.warn(`[AI Local Bridge] Port ${portToTry} sedang dipakai, mencoba port ${portToTry + 1}...`);
            startServer(portToTry + 1);
            return;
        }
        console.error(`[AI Local Bridge] Gagal menjalankan server pada port ${portToTry}:`, err.message);
        process.exit(1);
    };

    const onListening = () => {
        server.off('error', onError);
        activePort = portToTry;
        console.log('======================================================');
        console.log(`[AI Local Bridge v${VERSION}] Aktif di http://${HOST}:${activePort}`);
        console.log(`[Project ID]      ${PROJECT_ID}`);
        console.log(`[Folder Scope]    ${PROJECT_ROOT}`);
        console.log(`[Status Git]      ${hasGitRepo() ? 'Aktif (.git ditemukan)' : 'Tidak ada .git (Auto-backup aktif)'}`);
        console.log(`[Backup Dir]      ${BACKUP_ROOT}`);
        console.log('======================================================');
    };

    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(portToTry, HOST);
}

startServer(START_PORT);