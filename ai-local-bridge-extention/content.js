(() => {
  if (window.__aiBridgeLoaded) return;
  window.__aiBridgeLoaded = true;

  let mode = 'semi'; // 'semi' (default) | 'auto'
  let autoTurns = 0;
  const MAX_AUTO_TURNS = 6;
  let lastProcessedSignature = '';
  let pendingDeleteCommand = null;
  let statusIntervalId = null;

  function isContextValid() {
    try {
      return Boolean(chrome && chrome.runtime && chrome.runtime.id);
    } catch {
      return false;
    }
  }

  function cleanupInvalidContext() {
    if (statusIntervalId) {
      clearInterval(statusIntervalId);
      statusIntervalId = null;
    }
    const existing = document.getElementById('ai-local-bridge-panel');
    if (existing) existing.remove();
  }

  const existingPanel = document.getElementById('ai-local-bridge-panel');
  if (existingPanel) existingPanel.remove();

  const panel = document.createElement('div');
  panel.id = 'ai-local-bridge-panel';
  panel.style.cssText = `
    position: fixed; bottom: 18px; right: 18px; z-index: 2147483647;
    width: 268px; background: #14171f; color: #f3f4f6;
    border: 1px solid #2d3343; border-radius: 10px;
    padding: 12px; font-family: system-ui, -apple-system, sans-serif;
    font-size: 12px; box-shadow: 0 10px 25px rgba(0,0,0,0.45);
    display: flex; flex-direction: column; gap: 8px;
  `;

  panel.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center;">
      <span id="bridge-status" style="font-weight:700; color:#f59e0b;">● Checking Bridge...</span>
      <span id="bridge-scope" style="font-size:10px; color:#9ca3af; max-width:115px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;"></span>
    </div>

    <div style="display:flex; gap:6px; align-items:center; background:#1e2330; padding:6px 8px; border-radius:6px;">
      <span style="color:#cbd5e1;">Mode:</span>
      <select id="bridge-mode" style="flex:1; background:#11131a; color:#fff; border:1px solid #374151; border-radius:4px; padding:3px 6px; font-size:11px;">
        <option value="semi" selected>Semi-Otomatis (Default)</option>
        <option value="auto">Otomatis</option>
      </select>
    </div>

    <button id="btn-copy-sys" type="button" style="cursor:pointer; padding:7px 8px; background:#2563eb; color:#fff; border:none; border-radius:6px; font-weight:600;">
      1. Copy Instruksi Folder
    </button>

    <button id="btn-scan-run" type="button" style="cursor:pointer; padding:7px 8px; background:#059669; color:#fff; border:none; border-radius:6px; font-weight:600;">
      2. Proses Perintah AI Terakhir
    </button>

    <div id="bridge-confirm-box" style="display:none; background:#3b1619; border:1px solid #ef4444; border-radius:6px; padding:8px; flex-direction:column; gap:6px;">
      <div id="bridge-confirm-text" style="color:#fecaca; font-size:11px; line-height:1.4;"></div>
      <div style="display:flex; gap:6px;">
        <button id="btn-confirm-del" type="button" style="flex:1; cursor:pointer; padding:5px; background:#dc2626; color:#fff; border:none; border-radius:4px; font-weight:600;">Ya, Hapus</button>
        <button id="btn-cancel-del" type="button" style="flex:1; cursor:pointer; padding:5px; background:#374151; color:#fff; border:none; border-radius:4px;">Batal</button>
      </div>
    </div>

    <div id="bridge-log" style="background:#0e1015; border-radius:6px; padding:7px; color:#cbd5e1; font-size:11px; line-height:1.4; max-height:92px; overflow-y:auto;">
      Siap. Klik "1. Copy Instruksi Folder" lalu paste ke chat.
    </div>
  `;

  document.body.appendChild(panel);

  const statusEl = document.getElementById('bridge-status');
  const scopeEl = document.getElementById('bridge-scope');
  const modeSelect = document.getElementById('bridge-mode');
  const logEl = document.getElementById('bridge-log');
  const confirmBox = document.getElementById('bridge-confirm-box');
  const confirmText = document.getElementById('bridge-confirm-text');

  function setLog(msg) {
    if (logEl) logEl.textContent = msg;
  }

  async function copyToClipboard(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // Lanjut ke fallback execCommand
    }

    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      ta.style.top = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }

  function sendBridgeMessage(msg, cb) {
    if (!isContextValid()) {
      cleanupInvalidContext();
      alert('Ekstensi baru saja di-reload. Silakan refresh (F5) halaman chat ini.');
      return;
    }
    try {
      chrome.runtime.sendMessage(msg, (res) => {
        if (chrome.runtime.lastError) {
          if (!isContextValid()) {
            cleanupInvalidContext();
            return;
          }
          cb({ ok: false, error: chrome.runtime.lastError.message });
          return;
        }
        cb(res);
      });
    } catch {
      cleanupInvalidContext();
    }
  }

  function refreshStatus() {
    if (!isContextValid()) {
      cleanupInvalidContext();
      return;
    }
    sendBridgeMessage({ type: 'BRIDGE_REQUEST', method: 'GET', path: '/status' }, (res) => {
      if (!statusEl || !scopeEl) return;
      if (res && res.ok && res.data && res.data.status === 'ok') {
        statusEl.textContent = '● Bridge Terhubung';
        statusEl.style.color = '#34d399';
        scopeEl.textContent = res.data.projectName || '';
        scopeEl.title = `${res.data.projectRoot} | Git: ${res.data.hasGit ? 'Ya' : 'Tidak'}`;
      } else {
        statusEl.textContent = '● Bridge Offline';
        statusEl.style.color = '#f87171';
        scopeEl.textContent = '';
      }
    });
  }

  refreshStatus();
  statusIntervalId = setInterval(refreshStatus, 5000);

  modeSelect.addEventListener('change', (e) => {
    mode = e.target.value;
    autoTurns = 0;
    setLog(`Mode diubah ke: ${mode === 'auto' ? 'Otomatis' : 'Semi-Otomatis'}.`);
  });

  const SYSTEM_PROMPT = `Kamu terhubung dengan Local Project Bridge pada folder projek lokal yang sudah diizinkan pengguna.
Untuk menjalankan aksi pada folder projek, tulis TEPAT SATU blok kode dengan bahasa "bridge" berisi JSON valid:

\`\`\`bridge
{"action": "list_files"}
\`\`\`

Aksi yang tersedia (field "action"):
- "list_files" -> tanpa field tambahan
- "read_file" -> sertakan "filepath" (path relatif dari root projek)
- "write_file" -> sertakan "filepath" dan "content" (isi file lengkap sebagai string JSON valid)
- "delete_file" -> sertakan "filepath" (memerlukan konfirmasi pengguna)

Aturan kerja:
- Selalu panggil "list_files" dan "read_file" pada file terkait terlebih dahulu sebelum mengubah isi file.
- Edit hanya file yang relevan pada folder yang sudah berisi file; susun struktur file yang sesuai pada folder kosong.
- Jelaskan rencana dan alasan sebelum memindah atau menghapus file.
- Jangan menulis blok kode berlabel bridge di luar perintah eksekusi yang aktif.`;

  document.getElementById('btn-copy-sys').addEventListener('click', async () => {
    const copied = await copyToClipboard(SYSTEM_PROMPT);
    if (copied) {
      setLog('Instruksi folder berhasil disalin! Paste (Ctrl+V) ke chat AI.');
    } else {
      setLog('Gagal menyalin ke clipboard. Coba klik area chat lalu tekan tombol lagi.');
    }
  });

  function parseBridgeJson(raw) {
    try {
      return JSON.parse(raw);
    } catch {
      const actionMatch = raw.match(/"action"\s*:\s*"([^"]+)"/);
      const pathMatch = raw.match(/"filepath"\s*:\s*"([^"]+)"/);
      const contentStart = raw.search(/"content"\s*:\s*"/);

      if (!actionMatch) {
        throw new Error('Tidak dapat membaca field "action".');
      }

      const payload = { action: actionMatch[1] };
      if (pathMatch) {
        payload.filepath = pathMatch[1];
      }

      if (payload.action === 'write_file' && contentStart !== -1) {
        const afterKey = raw.slice(contentStart).replace(/^"content"\s*:\s*"/, '');
        const endIdx = afterKey.lastIndexOf('"');
        if (endIdx === -1) {
          throw new Error('Field "content" tidak memiliki tanda kutip penutup.');
        }
        let bodyText = afterKey.slice(0, endIdx);
        bodyText = bodyText
          .replace(/\\r\\n/g, '\n')
          .replace(/\\n/g, '\n')
          .replace(/\\t/g, '\t')
          .replace(/\\"/g, '"')
          .replace(/\\\\/g, '\\');
        payload.content = bodyText;
        return payload;
      }

      throw new Error('Format JSON tidak valid.');
    }
  }

  function extractLatestCommand() {
    const codeEls = Array.from(document.querySelectorAll('code, pre'));
    for (let i = codeEls.length - 1; i >= 0; i--) {
      const el = codeEls[i];
      if (el.closest('#ai-local-bridge-panel')) continue;
      const txt = (el.innerText || '').trim();
      if (txt.startsWith('{') && txt.includes('"action"')) {
        return parseBridgeJson(txt);
      }
    }

    const mainEl = document.querySelector('main, [role="main"]') || document.body;
    const text = mainEl.innerText || '';
    const idx = text.lastIndexOf('{"action"');
    if (idx !== -1) {
      const candidate = text.slice(idx).trim();
      let depth = 0;
      let endPos = -1;
      for (let j = 0; j < candidate.length; j++) {
        if (candidate[j] === '{') depth++;
        else if (candidate[j] === '}') {
          depth--;
          if (depth === 0) {
            endPos = j + 1;
            break;
          }
        }
      }
      if (endPos !== -1) {
        return parseBridgeJson(candidate.slice(0, endPos));
      }
    }

    return null;
  }

  function injectResultToChat(formattedResult, shouldAutoSend) {
    const candidates = Array.from(document.querySelectorAll('textarea, div[contenteditable="true"]'))
      .filter((el) => {
        const rect = el.getBoundingClientRect();
        return rect.width > 120 && rect.height > 20 && !el.closest('#ai-local-bridge-panel');
      });

    const inputEl = candidates[candidates.length - 1];
    if (!inputEl) {
      copyToClipboard(formattedResult);
      setLog('Input chat tidak terdeteksi. Hasil disalin ke clipboard (Ctrl+V).');
      return;
    }

    inputEl.focus();

    if (inputEl.tagName === 'TEXTAREA') {
      inputEl.value = formattedResult;
      inputEl.dispatchEvent(new Event('input', { bubbles: true }));
    } else {
      inputEl.textContent = formattedResult;
      inputEl.dispatchEvent(new InputEvent('input', { bubbles: true, data: formattedResult }));
    }

    if (shouldAutoSend) {
      setTimeout(() => {
        const enterEvent = new KeyboardEvent('keydown', {
          key: 'Enter',
          code: 'Enter',
          keyCode: 13,
          which: 13,
          bubbles: true,
          cancelable: true
        });
        inputEl.dispatchEvent(enterEvent);
      }, 250);
      setLog('Hasil dikirim otomatis ke chat.');
    } else {
      setLog('Hasil dimasukkan ke kotak chat. Tekan Enter / kirim.');
    }
  }

  function executeCommandPayload(cmdPayload) {
    if (cmdPayload.action === 'delete_file' && cmdPayload.confirmed !== true) {
      pendingDeleteCommand = cmdPayload;
      confirmText.textContent = `Konfirmasi hapus file: "${cmdPayload.filepath}"? (Backup akan disimpan sebelum dihapus)`;
      confirmBox.style.display = 'flex';
      setLog(`Menunggu konfirmasi hapus: ${cmdPayload.filepath}`);
      return;
    }

    sendBridgeMessage({ type: 'BRIDGE_REQUEST', method: 'POST', payload: cmdPayload }, (res) => {
      if (!res || !res.ok) {
        const errMsg = res?.data?.error || res?.error || 'Gagal menjalankan perintah.';
        setLog(`Error: ${errMsg}`);
        injectResultToChat(`[Bridge Error]: ${errMsg}`, false);
        return;
      }

      const formatted = `[Hasil Bridge - ${cmdPayload.action}]:\n\`\`\`json\n${JSON.stringify(res.data.result, null, 2)}\n\`\`\``;
      setLog(`Sukses: ${cmdPayload.action} ${cmdPayload.filepath || ''}`);

      if (mode === 'auto' && autoTurns < MAX_AUTO_TURNS) {
        autoTurns += 1;
        injectResultToChat(formatted, true);
      } else {
        injectResultToChat(formatted, false);
      }
    });
  }

  document.getElementById('btn-confirm-del').addEventListener('click', () => {
    if (!pendingDeleteCommand) return;
    const toDelete = { ...pendingDeleteCommand, confirmed: true };
    pendingDeleteCommand = null;
    confirmBox.style.display = 'none';
    executeCommandPayload(toDelete);
  });

  document.getElementById('btn-cancel-del').addEventListener('click', () => {
    if (!pendingDeleteCommand) return;
    const cancelledFile = pendingDeleteCommand.filepath;
    pendingDeleteCommand = null;
    confirmBox.style.display = 'none';
    setLog(`Penghapusan "${cancelledFile}" dibatalkan.`);
    injectResultToChat(`[Bridge Info]: Penghapusan file "${cancelledFile}" dibatalkan oleh pengguna.`, false);
  });

  document.getElementById('btn-scan-run').addEventListener('click', () => {
    try {
      const cmd = extractLatestCommand();
      if (!cmd) {
        setLog('Tidak ada blok perintah JSON ditemukan pada respons AI.');
        return;
      }
      autoTurns = 0;
      executeCommandPayload(cmd);
    } catch (e) {
      setLog(`JSON perintah tidak valid: ${e.message}`);
    }
  });

  const observer = new MutationObserver(() => {
    if (!isContextValid()) {
      observer.disconnect();
      cleanupInvalidContext();
      return;
    }
    if (mode !== 'auto') return;
    try {
      const cmd = extractLatestCommand();
      if (!cmd) return;
      const sig = JSON.stringify(cmd);
      if (sig === lastProcessedSignature) return;

      clearTimeout(window.__bridgeAutoTimer);
      window.__bridgeAutoTimer = setTimeout(() => {
        if (!isContextValid()) return;
        const latestCmd = extractLatestCommand();
        if (!latestCmd) return;
        const latestSig = JSON.stringify(latestCmd);
        if (latestSig === lastProcessedSignature) return;
        lastProcessedSignature = latestSig;
        executeCommandPayload(latestCmd);
      }, 1500);
    } catch {
      // Abaikan saat streaming belum selesai
    }
  });

  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
})();