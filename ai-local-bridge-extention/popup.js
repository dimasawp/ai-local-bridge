const tabStatusEl = document.getElementById('tab-status');
const chatUrlEl = document.getElementById('chat-url');
const bindingInfoEl = document.getElementById('binding-info');
const serverSelectEl = document.getElementById('server-select');
const btnActivateEl = document.getElementById('btn-activate');
const logEl = document.getElementById('popup-log');
const importFileEl = document.getElementById('import-file');

let currentTab = null;
let currentState = null;

function setLog(msg) {
  logEl.textContent = msg;
}

async function getActiveTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return tabs && tabs[0] ? tabs[0] : null;
}

function sendBg(message) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(message, (res) => {
      if (chrome.runtime.lastError) {
        resolve({ ok: false, error: chrome.runtime.lastError.message });
        return;
      }
      resolve(res || { ok: false, error: 'Respons kosong dari background.' });
    });
  });
}

function renderState(data) {
  currentState = data;
  const { tabState, context } = data;
  const servers = context?.activeServers || [];
  const binding = context?.binding || null;
  const matchedServer = context?.matchedServer || null;
  const mismatch = Boolean(context?.mismatch);

  chatUrlEl.textContent = context?.chatUrl || currentTab?.url || '-';

  const isDockActive = Boolean(binding || tabState?.activated);
  if (isDockActive) {
    tabStatusEl.textContent = binding ? 'Terikat pada URL ini' : 'Aktif sementara di URL ini';
    tabStatusEl.className = 'status-ok';
  } else {
    tabStatusEl.textContent = 'URL belum terikat';
    tabStatusEl.className = 'status-warn';
  }

  if (btnActivateEl) {
    if (isDockActive) {
      btnActivateEl.disabled = true;
      btnActivateEl.textContent = binding ? 'Terikat & Aktif' : 'Tab Aktif';
    } else {
      btnActivateEl.disabled = false;
      btnActivateEl.textContent = 'Aktifkan Tab';
    }
  }

  if (mismatch && binding) {
    bindingInfoEl.innerHTML = `<span class="status-err">MISMATCH:</span> Terikat ke <b>${binding.projectId}</b>, server aktif berbeda.`;
  } else if (binding && matchedServer) {
    bindingInfoEl.innerHTML = `<span class="status-ok">Terikat:</span> <b>${binding.projectId}</b> (port ${matchedServer.port})`;
  } else if (binding) {
    bindingInfoEl.innerHTML = `<span class="status-warn">Terikat (Offline):</span> <b>${binding.projectId}</b> (port ${binding.lastKnownPort || '-'})`;
  } else {
    bindingInfoEl.textContent = 'Belum terikat ke projek mana pun (dock ditutup otomatis saat pindah ke URL lain).';
  }

  const preferredProjectId = tabState?.selectedProjectId || null;
  const preferredPort = typeof tabState?.selectedPort === 'number' ? tabState.selectedPort : null;

  serverSelectEl.innerHTML = '';
  if (servers.length === 0) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = 'Tidak ada server aktif (3333–3345)';
    serverSelectEl.appendChild(opt);
    serverSelectEl.title = '';
  } else {
    if (servers.length > 1 && !binding && !preferredProjectId) {
      const placeholder = document.createElement('option');
      placeholder.value = '';
      placeholder.textContent = `-- Pilih 1 dari ${servers.length} server aktif --`;
      serverSelectEl.appendChild(placeholder);
    }
    for (const srv of servers) {
      const opt = document.createElement('option');
      const fullLabel = `${srv.projectName} [:${srv.port}] (${srv.projectId})`;
      opt.value = `${srv.port}::${srv.projectId}`;
      opt.textContent = fullLabel;
      opt.title = fullLabel;
      const isSelectedByTarget = preferredProjectId
        ? srv.projectId === preferredProjectId && (preferredPort === null || srv.port === preferredPort)
        : false;
      if (isSelectedByTarget) {
        opt.selected = true;
        serverSelectEl.title = fullLabel;
      } else if (!preferredProjectId && matchedServer && matchedServer.projectId === srv.projectId) {
        opt.selected = true;
        serverSelectEl.title = fullLabel;
      } else if (!preferredProjectId && !binding && servers.length === 1) {
        opt.selected = true;
        serverSelectEl.title = fullLabel;
      }
      serverSelectEl.appendChild(opt);
    }
  }
}

serverSelectEl.addEventListener('change', async () => {
  const selectedOpt = serverSelectEl.options[serverSelectEl.selectedIndex];
  serverSelectEl.title = selectedOpt ? selectedOpt.title || selectedOpt.textContent : '';
  const selected = getSelectedServer();
  if (!currentTab?.id) return;
  const res = await sendBg({
    type: 'SELECT_TAB_TARGET',
    tabId: currentTab.id,
    projectId: selected ? selected.projectId : null,
    port: selected ? selected.port : null
  });
  if (res.ok && res.tabState && currentState) {
    currentState = { ...currentState, tabState: res.tabState };
  }
  if (selected) {
    setLog(`Target tab dipilih: ${selected.projectName} [:${selected.port}].`);
  }
});

async function refreshPopup() {
  currentTab = await getActiveTab();
  if (!currentTab || !currentTab.id) {
    setLog('Tidak ada tab aktif.');
    return;
  }

  const res = await sendBg({
    type: 'GET_TAB_CONTEXT',
    tabId: currentTab.id,
    chatUrl: currentTab.url
  });

  if (!res.ok) {
    setLog(`Gagal memuat state: ${res.error}`);
    return;
  }
  renderState(res);
}

function getSelectedServer() {
  const val = serverSelectEl.value;
  if (!val || !val.includes('::')) return null;
  const [portStr, projectId] = val.split('::');
  const port = Number(portStr);
  const found = (currentState?.context?.activeServers || []).find(
    (s) => s.port === port && s.projectId === projectId
  );
  return found || null;
}

btnActivateEl.addEventListener('click', async () => {
  if (!currentTab?.id) return;
  setLog('Mengaktifkan bridge di tab ini...');
  const res = await sendBg({
    type: 'ACTIVATE_TAB_BRIDGE',
    tabId: currentTab.id
  });
  if (!res.ok) {
    setLog(`Gagal aktivasi: ${res.error}`);
    return;
  }
  renderState(res);
  setLog('Bridge aktif di tab ini.');
});

document.getElementById('btn-rescan').addEventListener('click', async () => {
  setLog('Memindai server lokal (3333–3345)...');
  await refreshPopup();
  const count = currentState?.context?.activeServers?.length || 0;
  setLog(`Scan selesai: ${count} server aktif.`);
});

document.getElementById('btn-bind').addEventListener('click', async () => {
  if (!currentTab?.id) return;
  const selected = getSelectedServer();
  if (!selected) {
    setLog('Pilih server projek terlebih dahulu sebelum bind.');
    return;
  }
  const res = await sendBg({
    type: 'BIND_CHAT_URL',
    tabId: currentTab.id,
    chatUrl: currentTab.url,
    projectId: selected.projectId,
    projectName: selected.projectName,
    projectRoot: selected.projectRoot,
    port: selected.port
  });
  if (!res.ok) {
    setLog(`Gagal bind: ${res.error}`);
    return;
  }
  renderState(res);
  setLog(`Chat terikat ke ${selected.projectId} (port ${selected.port}).`);
});

document.getElementById('btn-unbind').addEventListener('click', async () => {
  if (!currentTab?.id) return;
  const res = await sendBg({
    type: 'UNBIND_CHAT_URL',
    tabId: currentTab.id,
    chatUrl: currentTab.url
  });
  if (!res.ok) {
    setLog(`Gagal unbind: ${res.error}`);
    return;
  }
  renderState(res);
  setLog('Binding URL chat dilepas.');
});

document.getElementById('btn-export').addEventListener('click', async () => {
  const res = await sendBg({ type: 'EXPORT_BINDINGS' });
  if (!res.ok) {
    setLog(`Gagal export: ${res.error}`);
    return;
  }
  const blob = new Blob([JSON.stringify(res, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'ai-local-bridge-bindings-v0.1.0.json';
  a.click();
  URL.revokeObjectURL(url);
  setLog('Binding berhasil di-export ke JSON.');
});

document.getElementById('btn-import').addEventListener('click', async (e) => {
  importFileEl.click();
});

importFileEl.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const res = await sendBg({ type: 'IMPORT_BINDINGS', data: parsed });
    if (!res.ok) {
      setLog(`Gagal import: ${res.error}`);
      return;
    }
    await refreshPopup();
    setLog('Binding berhasil di-import.');
  } catch (err) {
    setLog(`File JSON tidak valid: ${err.message}`);
  } finally {
    importFileEl.value = '';
  }
});

refreshPopup();