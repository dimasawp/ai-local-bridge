const HOST = '127.0.0.1';
const PORT_MIN = 3333;
const PORT_MAX = 3345;
const API_TOKEN = 'lokal-bridge-token-aman';

const STORAGE_KEYS = {
  URL_BINDINGS: 'aiBridgeUrlBindings', // { [canonicalChatUrl]: { projectId, projectName, lastKnownPort, updatedAt } }
  PROJECT_META: 'aiBridgeProjectMeta', // { [projectId]: { projectId, projectName, projectRoot, lastKnownPort, updatedAt } }
  TAB_STATE: 'aiBridgeTabState'        // { [tabId]: { activated, selectedProjectId, selectedPort, updatedAt } }
};

const memoryTabState = new Map();

function getSessionStorage() {
  return chrome.storage && chrome.storage.session ? chrome.storage.session : null;
}

async function readTabStateMap() {
  const sessionStore = getSessionStorage();
  if (sessionStore) {
    try {
      const res = await sessionStore.get(STORAGE_KEYS.TAB_STATE);
      return res[STORAGE_KEYS.TAB_STATE] || {};
    } catch {
      // Fallback ke memori jika session storage tidak tersedia
    }
  }
  return Object.fromEntries(memoryTabState.entries());
}

async function writeTabStateMap(nextMap) {
  const sessionStore = getSessionStorage();
  if (sessionStore) {
    try {
      await sessionStore.set({ [STORAGE_KEYS.TAB_STATE]: nextMap });
      return;
    } catch {
      // Fallback ke memori
    }
  }
  memoryTabState.clear();
  for (const [k, v] of Object.entries(nextMap)) {
    memoryTabState.set(k, v);
  }
}

async function getTabState(tabId) {
  if (typeof tabId !== 'number') return { activated: false };
  const map = await readTabStateMap();
  return map[String(tabId)] || { activated: false };
}

async function setTabState(tabId, patch) {
  if (typeof tabId !== 'number') return { activated: false };
  const map = await readTabStateMap();
  const key = String(tabId);
  const current = map[key] || { activated: false };
  const updated = {
    ...current,
    ...patch,
    updatedAt: Date.now()
  };
  map[key] = updated;
  await writeTabStateMap(map);
  return updated;
}

function normalizeChatUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '') || `${parsed.origin}/`;
  } catch {
    return rawUrl.split('#')[0].split('?')[0];
  }
}

async function getBindingsData() {
  const data = await chrome.storage.local.get([STORAGE_KEYS.URL_BINDINGS, STORAGE_KEYS.PROJECT_META]);
  return {
    urlBindings: data[STORAGE_KEYS.URL_BINDINGS] || {},
    projectMeta: data[STORAGE_KEYS.PROJECT_META] || {}
  };
}

async function probePort(port, timeoutMs = 450) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`http://${HOST}:${port}/status`, {
      method: 'GET',
      signal: controller.signal
    });
    if (!res.ok) return null;
    const json = await res.json();
    if (!json || json.status !== 'ok' || !json.projectId) return null;
    return {
      port,
      url: `http://${HOST}:${port}`,
      version: json.version || 'unknown',
      projectId: json.projectId,
      projectName: json.projectName || 'unknown',
      projectRoot: json.projectRoot || '',
      hasGit: Boolean(json.hasGit),
      backupRoot: json.backupRoot || ''
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function discoverServers(preferredPort = null) {
  const ports = [];
  if (typeof preferredPort === 'number' && preferredPort >= PORT_MIN && preferredPort <= PORT_MAX) {
    ports.push(preferredPort);
  }
  for (let p = PORT_MIN; p <= PORT_MAX; p++) {
    if (!ports.includes(p)) ports.push(p);
  }

  const results = await Promise.all(ports.map((p) => probePort(p)));
  const activeServers = results.filter(Boolean).sort((a, b) => a.port - b.port);

  if (activeServers.length > 0) {
    const { projectMeta } = await getBindingsData();
    const updatedMeta = { ...projectMeta };
    for (const srv of activeServers) {
      updatedMeta[srv.projectId] = {
        projectId: srv.projectId,
        projectName: srv.projectName,
        projectRoot: srv.projectRoot,
        lastKnownPort: srv.port,
        updatedAt: Date.now()
      };
    }
    await chrome.storage.local.set({ [STORAGE_KEYS.PROJECT_META]: updatedMeta });
  }

  return activeServers;
}

async function resolveContextForUrl(rawUrl, preferredPort = null) {
  const chatUrl = normalizeChatUrl(rawUrl);
  const { urlBindings, projectMeta } = await getBindingsData();
  const binding = chatUrl ? urlBindings[chatUrl] || null : null;
  const meta = binding ? projectMeta[binding.projectId] || null : null;

  const hintPort = preferredPort || binding?.lastKnownPort || meta?.lastKnownPort || null;
  const activeServers = await discoverServers(hintPort);

  let matchedServer = null;
  let mismatch = false;

  if (binding) {
    matchedServer = activeServers.find((s) => s.projectId === binding.projectId) || null;
    if (!matchedServer && activeServers.length > 0) {
      mismatch = true;
    }
  }

  return {
    chatUrl,
    binding,
    meta,
    activeServers,
    matchedServer,
    mismatch
  };
}

async function bindChatUrlToProject(rawUrl, serverInfo) {
  const chatUrl = normalizeChatUrl(rawUrl);
  if (!chatUrl) {
    throw new Error('URL chat tidak valid untuk di-bind.');
  }
  if (!serverInfo || !serverInfo.projectId) {
    throw new Error('Informasi server/projek tidak valid.');
  }

  const { urlBindings, projectMeta } = await getBindingsData();
  const nextBindings = {
    ...urlBindings,
    [chatUrl]: {
      projectId: serverInfo.projectId,
      projectName: serverInfo.projectName,
      lastKnownPort: serverInfo.port,
      updatedAt: Date.now()
    }
  };

  const nextMeta = {
    ...projectMeta,
    [serverInfo.projectId]: {
      projectId: serverInfo.projectId,
      projectName: serverInfo.projectName,
      projectRoot: serverInfo.projectRoot || '',
      lastKnownPort: serverInfo.port,
      updatedAt: Date.now()
    }
  };

  await chrome.storage.local.set({
    [STORAGE_KEYS.URL_BINDINGS]: nextBindings,
    [STORAGE_KEYS.PROJECT_META]: nextMeta
  });

  return nextBindings[chatUrl];
}

async function unbindChatUrl(rawUrl) {
  const chatUrl = normalizeChatUrl(rawUrl);
  if (!chatUrl) return false;
  const { urlBindings } = await getBindingsData();
  if (!urlBindings[chatUrl]) return false;
  const nextBindings = { ...urlBindings };
  delete nextBindings[chatUrl];
  await chrome.storage.local.set({ [STORAGE_KEYS.URL_BINDINGS]: nextBindings });
  return true;
}

async function activateTabBridge(tabId) {
  const tab = await chrome.tabs.get(tabId);
  if (!tab || !tab.id) {
    throw new Error('Tab tidak ditemukan.');
  }

  await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    files: ['content.js']
  });

  const ctx = await resolveContextForUrl(tab.url);
  const defaultProjectId = ctx.matchedServer?.projectId || ctx.binding?.projectId || (ctx.activeServers.length === 1 ? ctx.activeServers[0].projectId : null);
  const defaultPort = ctx.matchedServer?.port || (ctx.activeServers.length === 1 ? ctx.activeServers[0].port : null);

  const tabState = await setTabState(tab.id, {
    activated: true,
    selectedProjectId: defaultProjectId,
    selectedPort: defaultPort
  });

  try {
    await chrome.tabs.sendMessage(tab.id, {
      type: 'BRIDGE_STATE_SYNC',
      tabState,
      context: ctx
    });
  } catch {
    // Abaikan jika content script belum siap menerima pesan langsung
  }

  return { tabState, context: ctx };
}

async function reinjectBoundTabs() {
  const { urlBindings } = await getBindingsData();
  const boundUrls = Object.keys(urlBindings || {});
  if (boundUrls.length === 0) return;

  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    if (!tab?.id || !tab?.url) continue;
    const normalizedUrl = normalizeChatUrl(tab.url);
    if (!normalizedUrl || !urlBindings[normalizedUrl]) continue;

    try {
      await activateTabBridge(tab.id);
    } catch {
      // Abaikan tab yang tidak dapat di-inject (misal chrome:// atau sedang tertutup)
    }
  }
}

async function sendBridgeHttpRequest({ port, path = '', method = 'POST', payload = {}, expectedProjectId = null }) {
  const servers = await discoverServers(port);
  let targetServer = null;

  if (typeof port === 'number') {
    targetServer = servers.find((s) => s.port === port) || null;
  }
  if (!targetServer && expectedProjectId) {
    targetServer = servers.find((s) => s.projectId === expectedProjectId) || null;
  }
  if (!targetServer && !expectedProjectId && servers.length === 1) {
    targetServer = servers[0];
  }

  if (!targetServer) {
    if (expectedProjectId) {
      return {
        ok: false,
        error: `Server untuk projectId "${expectedProjectId}" tidak ditemukan/aktif pada port ${PORT_MIN}–${PORT_MAX}.`
      };
    }
    return {
      ok: false,
      error: `Tidak ada server bridge aktif pada http://${HOST}:${port || PORT_MIN}.`
    };
  }

  if (expectedProjectId && targetServer.projectId !== expectedProjectId) {
    return {
      ok: false,
      mismatch: true,
      error: `MISMATCH: Server di port ${targetServer.port} adalah "${targetServer.projectId}", sedangkan binding chat adalah "${expectedProjectId}".`
    };
  }

  const targetUrl = `http://${HOST}:${targetServer.port}${path || ''}`;
  const options = {
    method,
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${API_TOKEN}`
    }
  };

  if (method === 'POST') {
    options.body = JSON.stringify(payload || {});
  }

  try {
    const res = await fetch(targetUrl, options);
    const data = await res.json();
    return {
      ok: res.ok,
      data,
      server: targetServer
    };
  } catch (err) {
    return {
      ok: false,
      error: err.message
    };
  }
}

chrome.runtime.onInstalled.addListener(() => {
  reinjectBoundTabs().catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
  reinjectBoundTabs().catch(() => {});
});

chrome.tabs.onActivated.addListener(async (activeInfo) => {
  if (!activeInfo || typeof activeInfo.tabId !== 'number') return;
  try {
    const tab = await chrome.tabs.get(activeInfo.tabId);
    if (!tab?.id || !tab?.url) return;
    const normalizedUrl = normalizeChatUrl(tab.url);
    if (!normalizedUrl) return;
    const { urlBindings } = await getBindingsData();
    if (!urlBindings[normalizedUrl]) return;
    const state = await getTabState(tab.id);
    if (state.activated) return;
    await activateTabBridge(tab.id);
  } catch {
    // Abaikan tab non-host atau tertutup
  }
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const map = await readTabStateMap();
  if (map[String(tabId)]) {
    delete map[String(tabId)];
    await writeTabStateMap(map);
  }
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (changeInfo.status !== 'complete' || !tab?.url) return;
  const normalizedUrl = normalizeChatUrl(tab.url);
  if (!normalizedUrl) return;

  const { urlBindings } = await getBindingsData();
  if (!urlBindings[normalizedUrl]) return;

  try {
    await activateTabBridge(tabId);
  } catch {
    // Abaikan jika URL tab bukan target yang diizinkan di manifest (misal chrome:// atau halaman non-host)
  }
});

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  const senderTabId = sender?.tab?.id;

  (async () => {
    try {
      switch (request.type) {
        case 'GET_TAB_CONTEXT': {
          const targetTabId = typeof request.tabId === 'number' ? request.tabId : senderTabId;
          const tab = typeof targetTabId === 'number' ? await chrome.tabs.get(targetTabId).catch(() => null) : null;
          const rawUrl = request.chatUrl || tab?.url || sender?.url || '';
          const tabState = await getTabState(targetTabId);
          const context = await resolveContextForUrl(rawUrl, tabState.selectedPort);
          sendResponse({ ok: true, tabState, context });
          return;
        }

        case 'ACTIVATE_TAB_BRIDGE': {
          const targetTabId = typeof request.tabId === 'number' ? request.tabId : senderTabId;
          const res = await activateTabBridge(targetTabId);
          sendResponse({ ok: true, ...res });
          return;
        }

        case 'DISCOVER_SERVERS': {
          const servers = await discoverServers(request.preferredPort || null);
          sendResponse({ ok: true, servers });
          return;
        }

        case 'BIND_CHAT_URL': {
          const targetTabId = typeof request.tabId === 'number' ? request.tabId : senderTabId;
          const tab = typeof targetTabId === 'number' ? await chrome.tabs.get(targetTabId).catch(() => null) : null;
          const rawUrl = request.chatUrl || tab?.url || '';
          const servers = await discoverServers(request.port || null);
          const serverInfo = servers.find((s) => s.projectId === request.projectId) || {
            projectId: request.projectId,
            projectName: request.projectName || request.projectId,
            projectRoot: request.projectRoot || '',
            port: request.port
          };
          const binding = await bindChatUrlToProject(rawUrl, serverInfo);
          const tabState = typeof targetTabId === 'number'
            ? await setTabState(targetTabId, {
                activated: true,
                selectedProjectId: serverInfo.projectId,
                selectedPort: serverInfo.port
              })
            : null;
          const context = await resolveContextForUrl(rawUrl, serverInfo.port);
          sendResponse({ ok: true, binding, tabState, context });
          return;
        }

        case 'UNBIND_CHAT_URL': {
          const targetTabId = typeof request.tabId === 'number' ? request.tabId : senderTabId;
          const tab = typeof targetTabId === 'number' ? await chrome.tabs.get(targetTabId).catch(() => null) : null;
          const rawUrl = request.chatUrl || tab?.url || '';
          const removed = await unbindChatUrl(rawUrl);
          const context = await resolveContextForUrl(rawUrl);
          sendResponse({ ok: true, removed, context });
          return;
        }

        case 'SELECT_TAB_TARGET': {
          const targetTabId = typeof request.tabId === 'number' ? request.tabId : senderTabId;
          const updated = await setTabState(targetTabId, {
            selectedProjectId: request.projectId || null,
            selectedPort: request.port || null
          });
          sendResponse({ ok: true, tabState: updated });
          return;
        }

        case 'EXPORT_BINDINGS': {
          const data = await getBindingsData();
          sendResponse({
            ok: true,
            exportedAt: new Date().toISOString(),
            version: '0.1.0',
            ...data
          });
          return;
        }

        case 'IMPORT_BINDINGS': {
          const incoming = request.data || {};
          const current = await getBindingsData();
          const mergedUrlBindings = {
            ...current.urlBindings,
            ...(incoming.urlBindings && typeof incoming.urlBindings === 'object' ? incoming.urlBindings : {})
          };
          const mergedProjectMeta = {
            ...current.projectMeta,
            ...(incoming.projectMeta && typeof incoming.projectMeta === 'object' ? incoming.projectMeta : {})
          };
          await chrome.storage.local.set({
            [STORAGE_KEYS.URL_BINDINGS]: mergedUrlBindings,
            [STORAGE_KEYS.PROJECT_META]: mergedProjectMeta
          });
          sendResponse({
            ok: true,
            urlBindings: mergedUrlBindings,
            projectMeta: mergedProjectMeta
          });
          return;
        }

        case 'BRIDGE_REQUEST': {
          const targetTabId = typeof request.tabId === 'number' ? request.tabId : senderTabId;
          const tabState = typeof targetTabId === 'number' ? await getTabState(targetTabId) : {};
          const result = await sendBridgeHttpRequest({
            port: request.port ?? tabState.selectedPort ?? null,
            path: request.path || '',
            method: request.method || 'POST',
            payload: request.payload || {},
            expectedProjectId: request.expectedProjectId ?? tabState.selectedProjectId ?? null
          });
          sendResponse(result);
          return;
        }

        default:
          sendResponse({ ok: false, error: `Tipe pesan tidak dikenal: ${request.type}` });
      }
    } catch (err) {
      sendResponse({ ok: false, error: err.message });
    }
  })();

  return true;
});