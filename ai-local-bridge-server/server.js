const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

// ============================================================================
// KONFIGURASI KEAMANAN & SCOPE
// ============================================================================
const PORT = process.env.BRIDGE_PORT || 3333;
const API_TOKEN = process.env.BRIDGE_TOKEN || 'lokal-bridge-token-aman';

const cliTarget = process.argv[2];
if (!cliTarget) {
    console.error('ERROR: Tentukan path folder target yang diizinkan.');
    console.error('Contoh: node server.js ~/Desktop/projek-kasir');
    process.exit(1);
}

const PROJECT_ROOT = path.resolve(cliTarget);
const PROJECT_NAME = path.basename(PROJECT_ROOT);
const BACKUP_ROOT = path.resolve(os.homedir(), '.ai-bridge-backups', PROJECT_NAME);

const IGNORED_DIRS = new Set(['node_modules', '.git', '.next', 'dist', 'build', '.cache', '__pycache__']);
const IGNORED_FILES = new Set(['.env', '.env.local', '.env.production']);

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
            const { action, filepath, content } = payload;
            let result;

            switch (action) {
                case 'get_info': {
                    result = {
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
                    result = {
                        filepath,
                        content: fs.readFileSync(absRead, 'utf-8')
                    };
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
                        filepath,
                        mode: existed ? 'updated' : 'created',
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
                        filepath,
                        deleted: true,
                        backupSavedTo: backupPath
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

server.listen(PORT, '127.0.0.1', () => {
    console.log('======================================================');
    console.log(`[AI Local Bridge] Berjalan di http://127.0.0.1:${PORT}`);
    console.log(`[Folder Scope]    ${PROJECT_ROOT}`);
    console.log(`[Status Git]      ${hasGitRepo() ? 'Aktif (.git ditemukan)' : 'Tidak ada .git (Auto-backup aktif)'}`);
    console.log(`[Backup Dir]      ${BACKUP_ROOT}`);
    console.log('======================================================');
});