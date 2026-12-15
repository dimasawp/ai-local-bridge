(() => {
  if (typeof window.__aiBridgeTeardown === 'function') {
    try {
      window.__aiBridgeTeardown();
    } catch {
      // Abaikan error saat teardown instance sebelumnya
    }
  }

  let isTornDown = false;
  let isContextVerifiedForCurrentUrl = false;
  let workflowMode = 'plan'; // 'plan' | 'build'
  let executionMode = 'semi'; // 'semi' | 'auto'
  const READ_ONLY_ACTIONS = new Set(['get_info', 'list_files', 'read_file']);
  let autoPrefixEnabled = true;
  let autoTurns = 0;
  const MAX_AUTO_TURNS = Infinity;
  const MAX_REPEATED_IDENTICAL_COMMANDS = 3;
  let lastExecutedCommandKey = '';
  let repeatedCommandCount = 0;
  const MAX_INLINE_CHARS = 14000;
  const MAX_LOG_ENTRIES = 5;
  let logHistory = [];
  let isLogExpanded = false;
  let lastProcessedSignature = '';
  let lastObservedDebounceSig = '';
  let pendingMutativeCommand = null;
  let statusIntervalId = null;
  let seedTimerId = null;
  let lastKnownUrl = window.location.href;
  let isCollapsed = false;
  let isInternalSubmitting = false;
  let domObserver = null;

  function normalizeComparableUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    try {
      const parsed = new URL(rawUrl);
      return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '') || `${parsed.origin}/`;
    } catch {
      return rawUrl.split('#')[0].split('?')[0].replace(/\/+$/, '');
    }
  }

  let currentContext = {
    chatUrl: normalizeComparableUrl(window.location.href),
    binding: null,
    meta: null,
    activeServers: [],
    matchedServer: null,
    mismatch: false
  };
  let currentTabState = {
    activated: false,
    activatedUrl: null,
    selectedProjectId: null,
    selectedPort: null
  };

  const registeredListeners = [];
  function addTrackedListener(target, type, handler, options) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(type, handler, options);
    registeredListeners.push({ target, type, handler, options });
  }

  function removeTrackedListeners() {
    while (registeredListeners.length > 0) {
      const item = registeredListeners.pop();
      try {
        item.target.removeEventListener(item.type, item.handler, item.options);
      } catch {
        // Abaikan jika target sudah tidak ada
      }
    }
  }

  function resetLoopGuard() {
    lastExecutedCommandKey = '';
    repeatedCommandCount = 0;
  }

  function buildCommandLoopKey(cmdPayload) {
    if (!cmdPayload || typeof cmdPayload !== 'object') return '';
    return JSON.stringify({
      action: cmdPayload.action || '',
      filepath: cmdPayload.filepath || '',
      startLine: cmdPayload.startLine ?? null,
      limit: cmdPayload.limit ?? null,
      content: cmdPayload.content ?? null,
      patches: cmdPayload.patches ?? null,
      operations: cmdPayload.operations ?? null,
      timestamp: cmdPayload.timestamp ?? null
    });
  }

  function isContextValid() {
    if (isTornDown) return false;
    try {
      return Boolean(chrome && chrome.runtime && chrome.runtime.id);
    } catch {
      return false;
    }
  }

  function isExtensionInvalidatedError(errMessage) {
    if (!isContextValid()) return true;
    if (!errMessage || typeof errMessage !== 'string') return false;
    return /extension context invalidated/i.test(errMessage);
  }

  function removeAllDockPanels() {
    document.querySelectorAll('#ai-local-bridge-panel').forEach((el) => el.remove());
  }

  function cleanupInstance(removePanel = true) {
    isTornDown = true;
    removeTrackedListeners();
    if (statusIntervalId) {
      clearInterval(statusIntervalId);
      statusIntervalId = null;
    }
    if (seedTimerId) {
      clearTimeout(seedTimerId);
      seedTimerId = null;
    }
    if (window.__bridgeAutoTimer) {
      clearTimeout(window.__bridgeAutoTimer);
      window.__bridgeAutoTimer = null;
    }
    if (domObserver) {
      try {
        domObserver.disconnect();
      } catch {
        // Abaikan jika sudah terputus
      }
      domObserver = null;
    }
    if (removePanel) {
      removeAllDockPanels();
    }
  }

  function cleanupInvalidContext() {
    autoPrefixEnabled = false;
    executionMode = 'semi';
    cleanupInstance(true);
  }

  window.__aiBridgeTeardown = () => {
    cleanupInstance(true);
  };

  removeAllDockPanels();

  const panel = document.createElement('div');
  panel.id = 'ai-local-bridge-panel';
  panel.style.cssText = `
    position: fixed; bottom: 18px; right: 18px; z-index: 2147483647;
    width: 308px; max-height: calc(100vh - 24px); background: #14171f; color: #f3f4f6;
    border: 1px solid #2d3343; border-radius: 10px;
    padding: 10px 12px; font-family: system-ui, -apple-system, sans-serif;
    font-size: 12px; box-shadow: 0 10px 25px rgba(0,0,0,0.45);
    display: flex; flex-direction: column; gap: 8px; pointer-events: auto;
    box-sizing: border-box;
  `;

  panel.innerHTML = `
    <div style="display:flex; flex-direction:column; gap:5px; padding-bottom:6px; border-bottom:1px solid #232938;">
      <div id="bridge-drag-header" style="display:flex; justify-content:space-between; align-items:center; gap:6px; cursor:grab; user-select:none;">
        <div style="display:flex; align-items:center; gap:5px; min-width:0;"><span id="bridge-dock-badge" style="font-size:10px; font-weight:700; padding:2px 7px; border-radius:4px; background:#273043; color:#e2e8f0; border:1px solid #3b465e; white-space:nowrap;">Bridge Dock</span><span id="bridge-version-badge" style="font-size:10px; font-weight:600; padding:1px 6px; border-radius:999px; background:#141822; color:#93c5fd; border:1px solid #2a354d; white-space:nowrap;">v0.3.0</span></div>
        <div style="display:flex; align-items:center; gap:4px;">
          <span id="bridge-mini-badge" style="font-size:10px; font-weight:700; padding:2px 6px; border-radius:4px; background:#1d4ed8; color:#fff;">PLAN</span>
          <button id="btn-toggle-collapse" type="button" title="Collapse / Expand" style="cursor:pointer; background:#1f2534; color:#e5e7eb; border:1px solid #374151; border-radius:4px; padding:1px 6px; font-size:11px; line-height:1.4;">_</button>
        </div>
      </div>
      <div style="display:flex; justify-content:flex-start; align-items:center; gap:6px; min-width:0;">
        <span id="bridge-status" style="font-weight:700; font-size:11px; color:#f59e0b; white-space:nowrap; flex-shrink:0;">● Checking...</span>
        <span id="bridge-scope" style="font-size:10px; color:#9ca3af; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;"></span>
      </div>
    </div>

    <div id="bridge-body" style="display:flex; flex-direction:column; gap:8px; overflow-y:auto; min-height:0;">
      <div id="bridge-alert-bar" style="display:none; background:#2a191c; border:1px solid #ef4444; border-radius:6px; padding:6px 8px; font-size:11px; color:#fecaca; line-height:1.35;"></div>

      <div style="display:flex; flex-direction:column; gap:5px; background:#1b202c; padding:7px; border-radius:6px; border:1px solid #272f41;">
        <div style="display:grid; grid-template-columns:1fr 1fr; gap:6px;">
          <button id="btn-phase-plan" type="button" style="cursor:pointer; padding:5px; border-radius:4px; border:1px solid #3b82f6; background:#1d4ed8; color:#fff; font-weight:700; font-size:11px;">Plan</button>
          <button id="btn-phase-build" type="button" style="cursor:pointer; padding:5px; border-radius:4px; border:1px solid #374151; background:#11131a; color:#cbd5e1; font-weight:600; font-size:11px;">Build</button>
        </div>
        <label style="display:flex; align-items:center; gap:6px; font-size:11px; color:#cbd5e1; cursor:pointer; user-select:none;">
          <input id="chk-auto-prefix" type="checkbox" checked style="margin:0; cursor:pointer;" />
          <span>Auto-sisipkan <code style="color:#93c5fd;">[MODE: PLAN/BUILD]</code> saat kirim</span>
        </label>
      </div>

      <div id="bridge-build-opts" style="display:none; gap:6px; align-items:center; background:#1e2330; padding:6px 8px; border-radius:6px;">
        <span style="color:#cbd5e1; font-size:11px;">Eksekusi:</span>
        <select id="bridge-exec-mode" style="flex:1; background:#11131a; color:#fff; border:1px solid #374151; border-radius:4px; padding:3px 6px; font-size:11px;">
          <option value="semi" selected>Semi-Otomatis</option>
          <option value="auto">Otomatis</option>
        </select>
      </div>

      <div style="display:flex; flex-direction:column; gap:4px;">
        <div style="font-size:10px; color:#9ca3af;">Kontrak Awal / Re-brief Sesi</div>
        <div style="display:grid; grid-template-columns:1fr 1fr; gap:6px;">
          <button id="btn-send-sys" type="button" style="cursor:pointer; padding:6px 7px; background:#2563eb; color:#fff; border:none; border-radius:6px; font-weight:600; font-size:11px;">
            Brief ke Chat
          </button>
          <button id="btn-copy-sys" type="button" style="cursor:pointer; padding:6px 7px; background:#273043; color:#f3f4f6; border:1px solid #3b465e; border-radius:6px; font-weight:600; font-size:11px;">
            Copy Brief
          </button>
        </div>
      </div>

      <div id="bridge-build-actions" style="display:none; flex-direction:column; gap:4px;">
        <div style="font-size:10px; color:#9ca3af;">Perintah AI Terakhir</div>
        <div style="display:grid; grid-template-columns:1fr 1fr; gap:6px;">
          <button id="btn-run-now" type="button" style="cursor:pointer; padding:6px 7px; background:#059669; color:#fff; border:none; border-radius:6px; font-weight:600; font-size:11px;">
            Jalankan
          </button>
          <button id="btn-copy-cmd" type="button" style="cursor:pointer; padding:6px 7px; background:#273043; color:#f3f4f6; border:1px solid #3b465e; border-radius:6px; font-weight:600; font-size:11px;">
            Copy JSON
          </button>
        </div>
      </div>

      <div id="bridge-confirm-box" style="display:none; background:#3b1619; border:1px solid #ef4444; border-radius:6px; padding:8px; flex-direction:column; gap:6px;">
        <div id="bridge-confirm-text" style="color:#fecaca; font-size:11px; line-height:1.4;"></div>
        <div style="display:flex; gap:6px;">
          <button id="btn-confirm-del" type="button" style="flex:1; cursor:pointer; padding:5px; background:#dc2626; color:#fff; border:none; border-radius:4px; font-weight:600;">Ya, Lanjutkan</button>
          <button id="btn-cancel-del" type="button" style="flex:1; cursor:pointer; padding:5px; background:#374151; color:#fff; border:none; border-radius:4px;">Batal</button>
        </div>
      </div>

      <div style="background:#0e1015; border-radius:6px; padding:6px 7px; border:1px solid #1f2430; display:flex; flex-direction:column; gap:4px;">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:6px;">
          <span style="font-size:10px; color:#9ca3af; font-weight:600;">Log Aktivitas</span>
          <button id="btn-toggle-log" type="button" title="Expand / Collapse 5 baris log" style="cursor:pointer; background:#1a1f2b; color:#cbd5e1; border:1px solid #2f374a; border-radius:4px; padding:0 6px; font-size:10px; line-height:1.45;">5L ▾</button>
        </div>
        <div id="bridge-log" style="color:#cbd5e1; font-size:11px; line-height:1.35; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">
          Siap. Kirim "Brief ke Chat" sekali di awal sesi.
        </div>
      </div>
    </div>
  `;
  
  if (document.body && !panel.isConnected) {
    document.body.appendChild(panel);
  }

  const dragHeaderEl = document.getElementById('bridge-drag-header');
  const bodyEl = document.getElementById('bridge-body');
  const btnCollapseEl = document.getElementById('btn-toggle-collapse');
  const miniBadgeEl = document.getElementById('bridge-mini-badge');
  const statusEl = document.getElementById('bridge-status');
  const scopeEl = document.getElementById('bridge-scope');
  const alertBarEl = document.getElementById('bridge-alert-bar');
  const btnPhasePlan = document.getElementById('btn-phase-plan');
  const btnPhaseBuild = document.getElementById('btn-phase-build');
  const chkAutoPrefix = document.getElementById('chk-auto-prefix');
  const buildOptsEl = document.getElementById('bridge-build-opts');
  const buildActionsEl = document.getElementById('bridge-build-actions');
  const execModeSelect = document.getElementById('bridge-exec-mode');
  const btnToggleLog = document.getElementById('btn-toggle-log');
  const logEl = document.getElementById('bridge-log');
  const confirmBox = document.getElementById('bridge-confirm-box');
  const confirmText = document.getElementById('bridge-confirm-text');

  function clampPanelToViewport() {
    if (!panel || !panel.isConnected) return;
    const margin = 12;
    const availH = Math.max(120, window.innerHeight - margin * 2);
    panel.style.maxHeight = `${availH}px`;

    const rect = panel.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;

    const maxLeft = Math.max(margin, window.innerWidth - rect.width - margin);
    const maxTop = Math.max(margin, window.innerHeight - rect.height - margin);

    if (panel.style.top && panel.style.top !== 'auto') {
      const curTop = parseFloat(panel.style.top);
      const clampedTop = Number.isFinite(curTop) ? Math.min(maxTop, Math.max(margin, curTop)) : maxTop;
      panel.style.top = `${clampedTop}px`;
      panel.style.bottom = 'auto';
    } else if (rect.top < margin || rect.bottom > window.innerHeight - margin) {
      panel.style.top = `${maxTop}px`;
      panel.style.bottom = 'auto';
    }

    if (panel.style.left && panel.style.left !== 'auto') {
      const curLeft = parseFloat(panel.style.left);
      const clampedLeft = Number.isFinite(curLeft) ? Math.min(maxLeft, Math.max(margin, curLeft)) : maxLeft;
      panel.style.left = `${clampedLeft}px`;
      panel.style.right = 'auto';
    }
  }

  addTrackedListener(window, 'resize', () => {
    if (!isContextValid()) return;
    clampPanelToViewport();
  });

  function getEffectiveExecutionMode() {
    if (workflowMode === 'plan') return 'auto';
    return execModeSelect?.value || executionMode;
  }

  function isCurrentUrlBoundOrActivated() {
    const normCurrent = normalizeComparableUrl(window.location.href);
    if (!normCurrent) return false;
    const ctxUrl = normalizeComparableUrl(currentContext?.chatUrl || '');
    if (ctxUrl && ctxUrl !== normCurrent) return false;

    if (currentContext && currentContext.binding) return true;

    const normActivated = normalizeComparableUrl(currentTabState?.activatedUrl || '');
    if (currentTabState?.activated && normActivated && normActivated === normCurrent) {
      return true;
    }
    return false;
  }

  function ensurePanelMounted() {
    if (isTornDown || !isContextValid() || !document.body) return;
    if (!isContextVerifiedForCurrentUrl || !isCurrentUrlBoundOrActivated()) {
      removeAllDockPanels();
      return;
    }
    if (!panel.isConnected || !document.getElementById('ai-local-bridge-panel')) {
      document.body.appendChild(panel);
    }
    clampPanelToViewport();
  }

  function formatClockNow() {
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const ss = String(now.getSeconds()).padStart(2, '0');
    return `${hh}:${mm}:${ss}`;
  }

  function renderLogView() {
    if (!logEl || !btnToggleLog) return;
    const visibleEntries = logHistory.slice(-MAX_LOG_ENTRIES);
    if (visibleEntries.length === 0) {
      logEl.textContent = 'Siap.';
    } else if (isLogExpanded) {
      logEl.style.whiteSpace = 'pre-line';
      logEl.style.overflowY = 'auto';
      logEl.style.textOverflow = 'clip';
      logEl.style.maxHeight = '86px';
      logEl.textContent = visibleEntries.join('\n');
      logEl.scrollTop = logEl.scrollHeight;
    } else {
      const latest = visibleEntries[visibleEntries.length - 1];
      logEl.style.whiteSpace = 'nowrap';
      logEl.style.overflowY = 'hidden';
      logEl.style.textOverflow = 'ellipsis';
      logEl.style.maxHeight = '20px';
      logEl.textContent = latest;
      logEl.title = latest;
    }
    btnToggleLog.textContent = isLogExpanded ? '1L ▴' : '5L ▾';
    requestAnimationFrame(clampPanelToViewport);
  }

  function setLog(msg, replaceLast = false) {
    if (!logEl) return;
    const line = `[${formatClockNow()}] ${msg}`;
    if (replaceLast && logHistory.length > 0) {
      logHistory[logHistory.length - 1] = line;
    } else {
      logHistory.push(line);
      if (logHistory.length > MAX_LOG_ENTRIES) {
        logHistory = logHistory.slice(logHistory.length - MAX_LOG_ENTRIES);
      }
    }
    renderLogView();
  }

  addTrackedListener(btnToggleLog, 'click', () => {
    isLogExpanded = !isLogExpanded;
    renderLogView();
  });

  renderLogView();

  // Dragging mini-dock
  (() => {
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let origLeft = 0;
    let origTop = 0;

    addTrackedListener(dragHeaderEl, 'mousedown', (e) => {
      if (e.target === btnCollapseEl) return;
      const rect = panel.getBoundingClientRect();
      dragging = true;
      startX = e.clientX;
      startY = e.clientY;
      origLeft = rect.left;
      origTop = rect.top;
      panel.style.left = `${origLeft}px`;
      panel.style.top = `${origTop}px`;
      panel.style.right = 'auto';
      panel.style.bottom = 'auto';
      dragHeaderEl.style.cursor = 'grabbing';
    });

    addTrackedListener(window, 'mousemove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      const maxX = Math.max(12, window.innerWidth - panel.offsetWidth - 12);
      const maxY = Math.max(12, window.innerHeight - panel.offsetHeight - 12);
      panel.style.left = `${Math.min(maxX, Math.max(12, origLeft + dx))}px`;
      panel.style.top = `${Math.min(maxY, Math.max(12, origTop + dy))}px`;
    });

    addTrackedListener(window, 'mouseup', () => {
      if (!dragging) return;
      dragging = false;
      dragHeaderEl.style.cursor = 'grab';
    });
  })();

  function applyCollapseUI() {
    if (!bodyEl || !btnCollapseEl || !panel) return;
    if (isCollapsed) {
      bodyEl.style.display = 'none';
      panel.style.width = 'auto';
      btnCollapseEl.textContent = '+';
    } else {
      bodyEl.style.display = 'flex';
      panel.style.width = '308px';
      btnCollapseEl.textContent = '_';
    }
    requestAnimationFrame(clampPanelToViewport);
  }

  addTrackedListener(btnCollapseEl, 'click', () => {
    isCollapsed = !isCollapsed;
    applyCollapseUI();
  });

  function renderWorkflowModeUI() {
    if (!btnPhasePlan || !btnPhaseBuild || !miniBadgeEl || !buildOptsEl || !buildActionsEl) return;
    const isBuild = workflowMode === 'build';

    btnPhasePlan.style.background = !isBuild ? '#1d4ed8' : '#11131a';
    btnPhasePlan.style.borderColor = !isBuild ? '#3b82f6' : '#374151';
    btnPhasePlan.style.color = !isBuild ? '#fff' : '#cbd5e1';

    btnPhaseBuild.style.background = isBuild ? '#047857' : '#11131a';
    btnPhaseBuild.style.borderColor = isBuild ? '#10b981' : '#374151';
    btnPhaseBuild.style.color = isBuild ? '#fff' : '#cbd5e1';

    miniBadgeEl.textContent = isBuild ? 'BUILD' : 'PLAN';
    miniBadgeEl.style.background = isBuild ? '#047857' : '#1d4ed8';

    buildOptsEl.style.display = isBuild ? 'flex' : 'none';
    buildActionsEl.style.display = isBuild ? 'flex' : 'none';
    requestAnimationFrame(clampPanelToViewport);
  }

  addTrackedListener(btnPhasePlan, 'click', () => {
    if (!isContextValid()) { cleanupInvalidContext(); return; }
    workflowMode = 'plan';
    autoTurns = 0;
    resetLoopGuard();
    lastObservedDebounceSig = '';
    renderWorkflowModeUI();
    setLog('Mode: PLAN (Read-Only, Otomatis). Hanya aksi baca yang diizinkan.');
  });

  addTrackedListener(btnPhaseBuild, 'click', () => {
    if (!isContextValid()) { cleanupInvalidContext(); return; }
    workflowMode = 'build';
    autoTurns = 0;
    resetLoopGuard();
    lastObservedDebounceSig = '';
    renderWorkflowModeUI();
    setLog('Mode: BUILD. Prompt berikutnya otomatis diawali [MODE: BUILD].');
  });

  addTrackedListener(chkAutoPrefix, 'change', (e) => {
    if (!isContextValid()) { cleanupInvalidContext(); return; }
    autoPrefixEnabled = e.target.checked;
    setLog(autoPrefixEnabled ? 'Auto-sisipkan tag mode aktif.' : 'Auto-sisipkan tag mode dimatikan.');
  });

  renderWorkflowModeUI();

  async function copyToClipboard(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // Fallback execCommand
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
      if (typeof cb === 'function') {
        cb({ ok: false, error: 'Konteks ekstensi tidak valid. Silakan refresh (F5) halaman.' });
      }
      return;
    }
    try {
      chrome.runtime.sendMessage(msg, (res) => {
        if (isTornDown) return;
        if (chrome.runtime.lastError) {
          const errMsg = chrome.runtime.lastError.message || 'Runtime error';
          if (isExtensionInvalidatedError(errMsg)) {
            cleanupInvalidContext();
            return;
          }
          if (typeof cb === 'function') {
            cb({ ok: false, error: errMsg });
          }
          return;
        }
        if (typeof cb === 'function') cb(res);
      });
    } catch (err) {
      if (isTornDown) return;
      if (isExtensionInvalidatedError(err?.message)) {
        cleanupInvalidContext();
        return;
      }
      if (typeof cb === 'function') {
        cb({ ok: false, error: err?.message || 'Gagal mengirim pesan ke background.' });
      }
    }
  }

  function renderContextUI() {
    if (!statusEl || !scopeEl || !alertBarEl) return;

    const servers = currentContext.activeServers || [];
    const binding = currentContext.binding || null;
    const matched = currentContext.matchedServer || null;
    const mismatch = Boolean(currentContext.mismatch);

    alertBarEl.style.display = 'none';

    if (mismatch && binding) {
      statusEl.textContent = '● Mismatch';
      statusEl.style.color = '#f87171';
      scopeEl.textContent = binding.projectId;
      alertBarEl.style.display = 'block';
      alertBarEl.textContent = `Binding chat (${binding.projectId}) tidak cocok dengan server aktif. Atur lewat ikon ekstensi.`;
      requestAnimationFrame(clampPanelToViewport);
      return;
    }

    if (matched) {
      statusEl.textContent = '● Connected';
      statusEl.style.color = '#34d399';
      scopeEl.textContent = `${matched.projectName} :${matched.port}`;
      scopeEl.title = `${matched.projectId} | ${matched.projectRoot || ''}`;
      requestAnimationFrame(clampPanelToViewport);
      return;
    }

    if (binding) {
      statusEl.textContent = '● Offline';
      statusEl.style.color = '#fbbf24';
      scopeEl.textContent = binding.projectId;
      alertBarEl.style.display = 'block';
      alertBarEl.style.borderColor = '#f59e0b';
      alertBarEl.style.background = '#2a2214';
      alertBarEl.style.color = '#fde68a';
      alertBarEl.textContent = `Server untuk ${binding.projectId} belum aktif.`;
      requestAnimationFrame(clampPanelToViewport);
      return;
    }

    scopeEl.textContent = 'Unbound';
    if (servers.length === 0) {
      statusEl.textContent = '● Offline';
      statusEl.style.color = '#f87171';
    } else if (servers.length > 1) {
      statusEl.textContent = `● ${servers.length} Servers`;
      statusEl.style.color = '#fbbf24';
    } else {
      statusEl.textContent = '● Ready';
      statusEl.style.color = '#60a5fa';
    }
    requestAnimationFrame(clampPanelToViewport);
  }

  function handleUrlChangeIfAny() {
    const currentHref = window.location.href;
    if (currentHref === lastKnownUrl) return false;
    lastKnownUrl = currentHref;
    isContextVerifiedForCurrentUrl = false;
    currentContext = {
      ...currentContext,
      chatUrl: normalizeComparableUrl(currentHref),
      binding: null,
      meta: null,
      matchedServer: null,
      mismatch: false
    };
    currentTabState = {
      ...currentTabState,
      activated: false,
      activatedUrl: null
    };
    pendingMutativeCommand = null;
    if (confirmBox) confirmBox.style.display = 'none';
    seedExistingCommandSignature();
    resetLoopGuard();
    lastObservedDebounceSig = '';
    removeAllDockPanels();
    refreshStatus();
    return true;
  }

  function refreshStatus() {
    if (!isContextValid()) {
      cleanupInvalidContext();
      return;
    }
    const requestedHref = window.location.href;
    const requestedNorm = normalizeComparableUrl(requestedHref);
    sendBridgeMessage({
      type: 'GET_TAB_CONTEXT',
      chatUrl: requestedHref
    }, (res) => {
      if (isTornDown || !res || !res.ok) return;
      if (normalizeComparableUrl(window.location.href) !== requestedNorm) return;
      currentContext = res.context || currentContext;
      currentTabState = res.tabState || currentTabState;
      isContextVerifiedForCurrentUrl = true;
      if (res.shouldCloseDock || !isCurrentUrlBoundOrActivated()) {
        removeAllDockPanels();
        return;
      }
      ensurePanelMounted();
      renderContextUI();
    });
  }

  function ensureRuntimeActive() {
    if (!isContextValid()) {
      cleanupInvalidContext();
      return false;
    }
    if (chkAutoPrefix && typeof chkAutoPrefix.checked === 'boolean') {
      autoPrefixEnabled = chkAutoPrefix.checked;
    }
    if (execModeSelect && execModeSelect.value) {
      executionMode = execModeSelect.value;
    }
    renderWorkflowModeUI();
    applyCollapseUI();
    renderLogView();
    ensurePanelMounted();
    if (!statusIntervalId) {
      statusIntervalId = setInterval(() => {
        if (!isContextValid()) {
          cleanupInvalidContext();
          return;
        }
        const urlChanged = handleUrlChangeIfAny();
        if (!urlChanged) {
          refreshStatus();
        }
      }, 2000);
    }
    if (!domObserver && document.body) {
      domObserver = createBridgeObserver();
      domObserver.observe(document.body, { childList: true, subtree: true, characterData: true });
    }
    return true;
  }

  addTrackedListener(window, 'popstate', () => {
    if (!isContextValid()) return;
    handleUrlChangeIfAny();
  });

  addTrackedListener(window, 'hashchange', () => {
    if (!isContextValid()) return;
    handleUrlChangeIfAny();
  });

  window.__aiBridgeSync = () => {
    if (!ensureRuntimeActive()) return;
    refreshStatus();
  };

  try {
    if (isContextValid() && chrome.runtime?.onMessage?.addListener) {
      chrome.runtime.onMessage.addListener((msg) => {
        if (isTornDown) return;
        if (!isContextValid()) {
          cleanupInvalidContext();
          return;
        }
        if (msg && msg.type === 'BRIDGE_STATE_SYNC') {
          if (msg.context) currentContext = msg.context;
          if (msg.tabState) currentTabState = msg.tabState;
          lastKnownUrl = window.location.href;
          isContextVerifiedForCurrentUrl = true;
          if (msg.shouldCloseDock || !isCurrentUrlBoundOrActivated()) {
            removeAllDockPanels();
            return;
          }
          ensureRuntimeActive();
          renderContextUI();
        }
      });
    }
  } catch (err) {
    if (isExtensionInvalidatedError(err?.message)) {
      cleanupInvalidContext();
    }
  }

  addTrackedListener(execModeSelect, 'change', (e) => {
    if (!isContextValid()) { cleanupInvalidContext(); return; }
    executionMode = e.target.value;
    autoTurns = 0;
    resetLoopGuard();
    lastObservedDebounceSig = '';
    if (executionMode === 'auto') {
      seedExistingCommandSignature();
    }
    setLog(`Eksekusi diubah ke: ${executionMode === 'auto' ? 'Otomatis' : 'Semi-Otomatis'}.`);
  });

  function getActiveTargetSpec() {
    const matched = currentContext.matchedServer;
    const binding = currentContext.binding;
    if (matched) {
      return {
        port: matched.port,
        expectedProjectId: matched.projectId,
        projectName: matched.projectName
      };
    }
    if (binding) {
      return {
        port: binding.lastKnownPort || null,
        expectedProjectId: binding.projectId,
        projectName: binding.projectName || binding.projectId
      };
    }
    if ((currentContext.activeServers || []).length === 1) {
      const only = currentContext.activeServers[0];
      return {
        port: only.port,
        expectedProjectId: null,
        projectName: only.projectName
      };
    }
    return {
      port: currentTabState.selectedPort || null,
      expectedProjectId: currentTabState.selectedProjectId || null,
      projectName: currentTabState.selectedProjectId || 'belum dipilih'
    };
  }

  // Kontrak dual-mode dikirim sekali di awal (atau saat Re-brief)
  function buildSessionBrief() {
    const target = getActiveTargetSpec();
    const projectLabel = target.expectedProjectId || target.projectName || 'projek lokal aktif';

    return `[BRIDGE CONTRACT]
Kamu terhubung dengan Local Project Bridge untuk projek target: "${projectLabel}".
Hanya rujuk dan operasikan file pada projek target ini; jangan mencampuradukkan konteks projek lain.\n\nWAJIB: Bridge ini memakai blok kode \\x60\\x60\\x60bridge JSON di respons teks, BUKAN native function/tool calling API (DILARANG memanggil bridge:read_file atau tool API).

Dalam percakapan ini, pengguna akan berganti fase menggunakan penanda di awal pesan:
1. \`[MODE: PLAN]\` -> Fokus pada diskusi, arsitektur, analisis trade-off, dan rencana langkah kerja. Akses bridge terbatas READ-ONLY saja (hanya aksi \`get_info\`, \`list_files\`, \`read_file\`, otomatis dieksekusi untuk inspeksi proyek); DILARANG melakukan mutasi/penghapusan file (\`write_file\`, \`patch_file\`, \`delete_file\`).
2. \`[MODE: BUILD]\` -> Fokus pada eksekusi ke folder projek. Untuk menjalankan aksi file, tulis TEPAT SATU blok kode dengan bahasa \`bridge\` berisi JSON valid:

\`\`\`bridge
{"action": "list_files"}
\`\`\`

Aksi yang tersedia:
- \`"get_info"\` -> info server & projek (diizinkan di \`[MODE: PLAN]\` & \`[MODE: BUILD]\`)
- \`"list_files"\` -> tanpa field tambahan (diizinkan di \`[MODE: PLAN]\` & \`[MODE: BUILD]\`)
- \`"read_file"\` -> sertakan \`"filepath"\` (diizinkan di \`[MODE: PLAN]\` & \`[MODE: BUILD]\`)
- \`"patch_file"\` -> sertakan \`"filepath"\` dan \`"patches": [{"search": "...", "replace": "..."}]\` (HANYA di \`[MODE: BUILD]\`; utamakan untuk edit sebagian file agar hemat token)
- \`"write_file"\` -> sertakan \`"filepath"\` dan \`"content"\` (HANYA di \`[MODE: BUILD]\`; gunakan untuk file baru atau penggantian penuh)
- \`"delete_file"\` -> sertakan \`"filepath"\` (HANYA di \`[MODE: BUILD]\`, memerlukan konfirmasi pengguna)\n- \`"list_backups"\` -> opsional \`"filepath"\` untuk filter (diizinkan di \`[MODE: PLAN]\` & \`[MODE: BUILD]\`)\n- \`"restore_backup"\` -> sertakan \`"filepath"\` dan opsional \`"timestamp"\` (HANYA di \`[MODE: BUILD]\`, memerlukan konfirmasi pengguna)

Aturan wajib:
- Selalu panggil \`"list_files"\` dan \`"read_file"\` pada file terkait terlebih dahulu sebelum mengubah isi file.
- Utamakan \`"patch_file"\` dengan blok \`"search"\` yang unik saat mengubah sebagian file berukuran sedang/besar; gunakan \`"write_file"\` untuk file baru atau perubahan menyeluruh.
- Edit hanya file yang relevan pada folder yang sudah berisi file; susun struktur file yang sesuai pada folder kosong.
- Jelaskan rencana dan alasan sebelum memindah atau menghapus file.
- Pada \`[MODE: PLAN]\`, jika perlu mengecek struktur atau isi file, boleh menggunakan aksi read-only (\`get_info\`, \`list_files\`, \`read_file\`), tetapi DILARANG keras menggunakan \`write_file\`, \`patch_file\`, atau \`delete_file\`.`;
  }

  function findChatInputElement() {
    const candidates = Array.from(document.querySelectorAll('textarea, div[contenteditable="true"]'))
      .filter((el) => {
        const rect = el.getBoundingClientRect();
        return rect.width > 120 && rect.height > 20 && !el.closest('#ai-local-bridge-panel');
      });
    return candidates[candidates.length - 1] || null;
  }

  function readInputText(el) {
    if (!el) return '';
    return el.tagName === 'TEXTAREA' ? (el.value || '') : (el.innerText || el.textContent || '');
  }

  function writeInputText(el, text) {
    if (!el) return;
    el.focus();
    if (el.tagName === 'TEXTAREA') {
      const desc = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value');
      if (desc && typeof desc.set === 'function') {
        desc.set.call(el, text);
      } else {
        el.value = text;
      }
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    } else {
      let insertedViaExec = false;
      try {
        const sel = window.getSelection();
        if (sel) {
          const range = document.createRange();
          range.selectNodeContents(el);
          sel.removeAllRanges();
          sel.addRange(range);
          insertedViaExec = Boolean(document.execCommand('insertText', false, text));
        }
      } catch {
        insertedViaExec = false;
      }

      if (!insertedViaExec) {
        el.textContent = text;
        el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
      }
    }
  }

  function isElementInteractableButton(btn) {
    if (!btn || btn.closest('#ai-local-bridge-panel')) return false;
    if (btn.disabled || btn.getAttribute('aria-disabled') === 'true') return false;
    const rect = btn.getBoundingClientRect();
    if (rect.width <= 12 || rect.height <= 12) return false;
    const style = window.getComputedStyle(btn);
    if (!style || style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
      return false;
    }
    return true;
  }

  function scoreSendButtonCandidate(btn, inputEl) {
    const ariaLabel = (btn.getAttribute('aria-label') || '').toLowerCase();
    const testId = (btn.getAttribute('data-testid') || '').toLowerCase();
    const titleAttr = (btn.getAttribute('title') || '').toLowerCase();
    const textLabel = (btn.innerText || '').toLowerCase();
    const combined = `${ariaLabel} ${testId} ${titleAttr} ${textLabel}`;

    if (
      combined.includes('stop') ||
      combined.includes('cancel') ||
      combined.includes('mic') ||
      combined.includes('voice') ||
      combined.includes('attach') ||
      combined.includes('upload') ||
      combined.includes('image')
    ) {
      return -1;
    }

    let score = 0;
    if (ariaLabel.includes('send') || ariaLabel.includes('kirim')) score += 60;
    if (testId.includes('send')) score += 55;
    if (titleAttr.includes('send') || titleAttr.includes('kirim')) score += 45;
    if (btn.type === 'submit') score += 35;
    if (textLabel.trim() === 'send' || textLabel.trim() === 'kirim') score += 40;

    const svgHints = Array.from(btn.querySelectorAll('svg, path, use, mat-icon'))
      .map((node) => `${node.getAttribute('data-testid') || ''} ${node.getAttribute('aria-label') || ''} ${node.textContent || ''}`.toLowerCase())
      .join(' ');
    if (svgHints.includes('send') || svgHints.includes('arrow-up') || svgHints.includes('paper-plane')) {
      score += 25;
    }

    if (score === 0) return -1;

    if (inputEl) {
      const inRect = inputEl.getBoundingClientRect();
      const btnRect = btn.getBoundingClientRect();
      const dx = Math.abs(btnRect.left - inRect.left);
      const dy = Math.abs(btnRect.top - inRect.top);
      if (dx < 900 && dy < 260) {
        score += 20;
      }
    }

    return score;
  }

  function findSendButton(inputEl) {
    const localScope = inputEl?.closest?.('form, [class*="input"], [class*="composer"], [class*="prompt"]');
    const scopes = localScope ? [localScope, document] : [document];

    for (const scope of scopes) {
      const candidates = Array.from(scope.querySelectorAll('button, [role="button"]'))
        .filter((btn) => isElementInteractableButton(btn));

      let bestBtn = null;
      let bestScore = -1;
      for (const btn of candidates) {
        const s = scoreSendButtonCandidate(btn, inputEl);
        if (s > bestScore) {
          bestScore = s;
          bestBtn = btn;
        }
      }
      if (bestBtn && bestScore >= 25) {
        return bestBtn;
      }
    }

    return null;
  }

  function dispatchEnterSequence(inputEl) {
    const opts = {
      key: 'Enter',
      code: 'Enter',
      keyCode: 13,
      which: 13,
      bubbles: true,
      cancelable: true
    };
    inputEl.dispatchEvent(new KeyboardEvent('keydown', opts));
    inputEl.dispatchEvent(new KeyboardEvent('keypress', opts));
    inputEl.dispatchEvent(new KeyboardEvent('keyup', opts));
  }

  function clickSendButtonSafely(sendBtn) {
    if (!sendBtn) return false;
    try {
      sendBtn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
    } catch {
      // Abaikan jika PointerEvent tidak didukung
    }
    try {
      sendBtn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    } catch {
      // Abaikan
    }
    sendBtn.click();
    return true;
  }

  function triggerSubmit(inputEl, onDone = null, attempt = 0) {
    if (!isContextValid()) {
      cleanupInvalidContext();
      return false;
    }
    if (!inputEl) return false;
    inputEl.focus();
    dispatchEnterSequence(inputEl);

    setTimeout(() => {
      if (!isContextValid()) {
        cleanupInvalidContext();
        return;
      }
      const afterFirstEnter = readInputText(inputEl).trim();
      if (afterFirstEnter.length === 0) {
        if (typeof onDone === 'function') onDone('Enter');
        return;
      }

      const sendBtnImmediate = findSendButton(inputEl);
      if (sendBtnImmediate && clickSendButtonSafely(sendBtnImmediate)) {
        if (typeof onDone === 'function') onDone('Tombol Send');
        return;
      }

      setTimeout(() => {
        if (!isContextValid()) {
          cleanupInvalidContext();
          return;
        }
        const afterRetryWait = readInputText(inputEl).trim();
        if (afterRetryWait.length === 0) {
          if (typeof onDone === 'function') onDone('Enter (tertunda)');
          return;
        }

        const sendBtnRetry = findSendButton(inputEl);
        if (sendBtnRetry && clickSendButtonSafely(sendBtnRetry)) {
          if (typeof onDone === 'function') onDone('Tombol Send (retry)');
          return;
        }

        if (attempt < 2) {
          setTimeout(() => {
            if (!isContextValid()) {
              cleanupInvalidContext();
              return;
            }
            triggerSubmit(inputEl, onDone, attempt + 1);
          }, 450);
          return;
        }

        if (typeof onDone === 'function') onDone('Enter (tombol Send belum aktif)');
      }, 350);
    }, 180);
    return true;
  }

  function attachTextAsFileToChat(text, filename, inputEl) {
    try {
      const file = new File([text], filename, { type: 'text/plain;charset=utf-8' });
      const dt = new DataTransfer();
      dt.items.add(file);

      const fileInputs = Array.from(document.querySelectorAll('input[type="file"]'))
        .filter((inp) => !inp.closest('#ai-local-bridge-panel'));

      for (const inp of fileInputs) {
        try {
          inp.files = dt.files;
          inp.dispatchEvent(new Event('change', { bubbles: true }));
          inp.dispatchEvent(new Event('input', { bubbles: true }));
          return true;
        } catch {
          // Coba input berikutnya
        }
      }

      const dropTarget = inputEl?.closest?.('form, [class*="input"], [class*="composer"], main') || document.body;
      for (const type of ['dragenter', 'dragover', 'drop']) {
        const ev = new DragEvent(type, {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt
        });
        dropTarget.dispatchEvent(ev);
      }
      return true;
    } catch {
      return false;
    }
  }

  function insertTextToChatInput(text, shouldAutoSend = false, meta = {}, onStatus = null) {
    if (!isContextValid()) {
      cleanupInvalidContext();
      return { ok: false, mode: 'none' };
    }
    const inputEl = findChatInputElement();
    if (!inputEl) return { ok: false, mode: 'none' };

    let payloadToWrite = text;
    let deliveryMode = 'inline';

    if (text.length > MAX_INLINE_CHARS) {
      const safeName = (meta.filename || 'bridge-output.txt').replace(/[^a-zA-Z0-9._-]/g, '_');
      const attached = attachTextAsFileToChat(text, safeName, inputEl);
      if (attached) {
        deliveryMode = 'file';
        payloadToWrite = meta.note || `Lampiran hasil bridge: ${safeName} (${text.length} karakter).`;
      } else {
        deliveryMode = 'truncated';
        payloadToWrite = text.slice(0, MAX_INLINE_CHARS) + `\n... [Terpotong otomatis: ${text.length - MAX_INLINE_CHARS} karakter tersisa. Gunakan startLine & limit pada read_file.]`;
      }
    }

    writeInputText(inputEl, payloadToWrite);
    if (typeof onStatus === 'function') onStatus('filled', deliveryMode);

    if (shouldAutoSend) {
      isInternalSubmitting = true;
      const submitDelay = deliveryMode === 'file' ? 650 : 250;
      setTimeout(() => {
        if (!isContextValid()) {
          cleanupInvalidContext();
          isInternalSubmitting = false;
          return;
        }
        if (typeof onStatus === 'function') onStatus('sending', deliveryMode);
        triggerSubmit(inputEl, (methodUsed) => {
          if (typeof onStatus === 'function') onStatus('sent', deliveryMode, methodUsed);
          setTimeout(() => {
            isInternalSubmitting = false;
          }, 350);
        });
      }, submitDelay);
    }

    return { ok: true, mode: deliveryMode };
  }

  function ensureModePrefixOnInput() {
    if (!isContextValid()) {
      cleanupInvalidContext();
      return;
    }
    if (!autoPrefixEnabled || isInternalSubmitting) return;
    const inputEl = findChatInputElement();
    if (!inputEl) return;

    const currentText = readInputText(inputEl);
    const trimmed = currentText.trim();
    if (!trimmed) return;

    // Jangan sisipkan tag mode ke kontrak awal atau hasil bridge otomatis
    if (trimmed.startsWith('[BRIDGE CONTRACT]') || trimmed.startsWith('[Hasil Bridge') || trimmed.startsWith('[Bridge ')) {
      return;
    }

    const desiredTag = workflowMode === 'build' ? '[MODE: BUILD | Blok ```bridge JSON saja, BUKAN tool call]' : '[MODE: PLAN]';
    const withoutOldTag = trimmed.replace(/^\[MODE:\s*(PLAN|BUILD)(?:\s*\|[^\]]*)?\]\s*/i, '');
    const nextText = `${desiredTag}\n${withoutOldTag}`;

    if (currentText.trim() !== nextText.trim()) {
      writeInputText(inputEl, nextText);
    }
  }

  // Intercept Enter di kotak chat (sebelum web chat memproses submit)
  addTrackedListener(document, 'keydown', (e) => {
    if (!isContextValid()) {
      cleanupInvalidContext();
      return;
    }
    if (!autoPrefixEnabled || isInternalSubmitting) return;
    if (e.key !== 'Enter' || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return;
    const target = e.target;
    if (!target || target.closest('#ai-local-bridge-panel')) return;
    const isChatBox = target.tagName === 'TEXTAREA' || target.isContentEditable || Boolean(target.closest('[contenteditable="true"]'));
    if (!isChatBox) return;

    ensureModePrefixOnInput();
  }, true);

  // Intercept klik tombol Send di halaman chat (Gemini / Claude)
  addTrackedListener(document, 'pointerdown', (e) => {
    if (!isContextValid()) {
      cleanupInvalidContext();
      return;
    }
    if (!autoPrefixEnabled || isInternalSubmitting) return;
    const btn = e.target?.closest?.('button, [role="button"]');
    if (!btn || btn.closest('#ai-local-bridge-panel')) return;
    const label = `${btn.getAttribute('aria-label') || ''} ${btn.innerText || ''}`.toLowerCase();
    if (label.includes('send') || label.includes('kirim') || btn.type === 'submit') {
      ensureModePrefixOnInput();
    }
  }, true);

  addTrackedListener(document.getElementById('btn-send-sys'), 'click', async () => {
    if (!isContextValid()) { cleanupInvalidContext(); return; }
    if (currentContext.mismatch) {
      setLog('Diblokir: Project mismatch terdeteksi pada chat ini.');
      return;
    }
    const briefText = buildSessionBrief();
    const inserted = insertTextToChatInput(briefText, false, { filename: 'bridge-contract.txt' });
    if (inserted.ok) {
      setLog('Kontrak dual-mode diisikan ke kotak chat. Kirim sekali untuk memulai.');
    } else {
      const copied = await copyToClipboard(briefText);
      setLog(copied ? 'Input chat tidak ditemukan; kontrak disalin ke clipboard.' : 'Gagal mengisi maupun menyalin kontrak.');
    }
  });

  addTrackedListener(document.getElementById('btn-copy-sys'), 'click', async () => {
    if (!isContextValid()) { cleanupInvalidContext(); return; }
    if (currentContext.mismatch) {
      setLog('Diblokir: Project mismatch terdeteksi pada chat ini.');
      return;
    }
    const copied = await copyToClipboard(buildSessionBrief());
    setLog(copied ? 'Kontrak dual-mode disalin ke clipboard.' : 'Gagal menyalin ke clipboard.');
  });

  function sanitizeBridgeJsonText(src) {
    let out = '';
    let inStr = false;
    let esc = false;
    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      if (esc) { out += ch; esc = false; continue; }
      if (ch === '\\') { out += ch; esc = true; continue; }
      if (ch === '"') { inStr = !inStr; out += ch; continue; }
      if (inStr && ch === '\r') { out += '\\r'; continue; }
      if (inStr && ch === '\n') { out += '\\n'; continue; }
      if (inStr && ch === '\t') { out += '\\t'; continue; }
      out += ch;
    }
    return out;
  }

  function parseBridgeJson(raw) {
    try {
      return JSON.parse(sanitizeBridgeJsonText(String(raw || '').trim()));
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

  function seedExistingCommandSignature() {
    try {
      const existingCmd = extractLatestCommand();
      if (existingCmd) {
        lastProcessedSignature = JSON.stringify(existingCmd);
        lastObservedDebounceSig = lastProcessedSignature;
      }
    } catch {
      // Abaikan jika blok JSON pada riwayat belum valid
    }
  }

  function describeDelivery(mode, shouldAutoSend, stage, methodUsed = '') {
    if (stage === 'filled') {
      if (mode === 'file') return 'Lampiran file disiapkan ke chat.';
      if (mode === 'truncated') return 'Hasil terpotong diisikan ke kotak chat.';
      return 'Hasil diisikan ke kotak chat.';
    }
    if (stage === 'sending') {
      return mode === 'file'
        ? 'Mengirim lampiran otomatis ke chat...'
        : 'Mengirim hasil otomatis ke chat...';
    }
    if (stage === 'sent') {
      const via = methodUsed ? ` (${methodUsed})` : '';
      if (mode === 'file') return `Lampiran terkirim otomatis${via}.`;
      if (mode === 'truncated') return `Hasil terpotong terkirim otomatis${via}.`;
      return `Hasil dikirim otomatis ke chat${via}.`;
    }
    return 'Hasil diproses.';
  }

  function deliverResultText(formattedResult, shouldAutoSend, meta = {}) {
    const res = insertTextToChatInput(formattedResult, shouldAutoSend, meta, (stage, mode, methodUsed) => {
      if (stage === 'filled') {
        setLog(describeDelivery(mode, shouldAutoSend, 'filled'));
      } else if (stage === 'sending') {
        setLog(describeDelivery(mode, shouldAutoSend, 'sending'));
      } else if (stage === 'sent') {
        setLog(describeDelivery(mode, shouldAutoSend, 'sent', methodUsed));
      }
    });

    if (!res.ok) {
      copyToClipboard(formattedResult);
      setLog('Input chat tidak terdeteksi; hasil disalin ke clipboard.');
      return;
    }

    if (!shouldAutoSend) {
      setLog(describeDelivery(res.mode, false, 'filled'));
    }
  }

  function executeCommandPayload(cmdPayload) {
    if (!isContextValid()) {
      cleanupInvalidContext();
      return;
    }
    const actionName = cmdPayload?.action || '';
    if (workflowMode !== 'build' && !READ_ONLY_ACTIONS.has(actionName)) {
      setLog(`Diblokir di mode PLAN: aksi "${actionName}" mutatif. Hanya get_info, list_files, read_file yang diizinkan.`);
      return;
    }

    if (currentContext.mismatch) {
      setLog('Diblokir: Project mismatch terdeteksi pada chat ini.');
      return;
    }

    if (!currentContext.binding && (currentContext.activeServers || []).length > 1) {
      setLog('Pilih dan bind projek terlebih dahulu karena ada >1 server aktif.');
      return;
    }

    if ((cmdPayload.action === 'delete_file' || cmdPayload.action === 'restore_backup') && cmdPayload.confirmed !== true) {
      pendingMutativeCommand = cmdPayload;
      if (cmdPayload.action === 'delete_file') {
        confirmText.textContent = `Konfirmasi hapus file: "${cmdPayload.filepath}"? (Backup akan disimpan sebelum dihapus)`;
        setLog(`Menunggu konfirmasi hapus: ${cmdPayload.filepath}`);
      } else {
        const tsLabel = cmdPayload.timestamp ? `snapshot ${cmdPayload.timestamp}` : 'snapshot terbaru';
        confirmText.textContent = `Konfirmasi restore "${cmdPayload.filepath}" dari ${tsLabel}? (Kondisi file saat ini akan di-backup jika ada)`;
        setLog(`Menunggu konfirmasi restore: ${cmdPayload.filepath} (${tsLabel})`);
      }
      confirmBox.style.display = 'flex';
      return;
    }

    const activeExecMode = getEffectiveExecutionMode();
    if (workflowMode === 'build') {
      executionMode = activeExecMode;
    }

    const loopKey = buildCommandLoopKey(cmdPayload);
    if (loopKey && loopKey === lastExecutedCommandKey) {
      repeatedCommandCount += 1;
    } else {
      lastExecutedCommandKey = loopKey;
      repeatedCommandCount = 1;
    }

    const isRepeatedLoop = activeExecMode === 'auto' && repeatedCommandCount > MAX_REPEATED_IDENTICAL_COMMANDS;
    if (isRepeatedLoop) {
      setLog(`Loop terdeteksi: ${cmdPayload.action}${cmdPayload.filepath ? ` (${cmdPayload.filepath})` : ''} berulang ${repeatedCommandCount}x; auto-send dihentikan.`);
      return;
    }

    const willAutoSend = activeExecMode === 'auto' && autoTurns < MAX_AUTO_TURNS;
    const nextTurnLabel = willAutoSend ? ` [turn ${autoTurns + 1}]` : '';

    setLog(`Menjalankan ${cmdPayload.action}${cmdPayload.filepath ? ` (${cmdPayload.filepath})` : ''}...${nextTurnLabel}`);

    const target = getActiveTargetSpec();
    sendBridgeMessage({
      type: 'BRIDGE_REQUEST',
      method: 'POST',
      port: target.port,
      expectedProjectId: target.expectedProjectId,
      payload: cmdPayload
    }, (res) => {
      if (isTornDown) return;
      if (!res || !res.ok) {
        const errMsg = res?.data?.error || res?.error || 'Gagal menjalankan perintah.';
        setLog(`Error: ${errMsg}`);
        const shouldAutoSendError = activeExecMode === 'auto' && autoTurns < MAX_AUTO_TURNS;
        if (shouldAutoSendError) {
          autoTurns += 1;
        }
        deliverResultText(`[Bridge Error]: ${errMsg}`, shouldAutoSendError, { filename: 'bridge-error.txt' });
        return;
      }

      repeatedCommandCount = 0;
      const formatted = `[Hasil Bridge - ${cmdPayload.action}]:\n\`\`\`json\n${JSON.stringify(res.data.result, null, 2)}\n\`\`\``;
      const fileSlug = (cmdPayload.filepath || cmdPayload.action || 'bridge-result').replace(/[^a-zA-Z0-9._-]/g, '_');
      const meta = { filename: `${fileSlug}.txt` };

      if (activeExecMode === 'auto' && autoTurns < MAX_AUTO_TURNS) {
        autoTurns += 1;
        deliverResultText(formatted, true, meta);
      } else {
        deliverResultText(formatted, false, meta);
      }
    });
  }

  addTrackedListener(document.getElementById('btn-confirm-del'), 'click', () => {
    if (!isContextValid()) { cleanupInvalidContext(); return; }
    if (!pendingMutativeCommand) return;
    const approvedCmd = { ...pendingMutativeCommand, confirmed: true };
    pendingMutativeCommand = null;
    confirmBox.style.display = 'none';
    executeCommandPayload(approvedCmd);
  });

  addTrackedListener(document.getElementById('btn-cancel-del'), 'click', () => {
    if (!isContextValid()) { cleanupInvalidContext(); return; }
    if (!pendingMutativeCommand) return;
    const cancelledAction = pendingMutativeCommand.action;
    const cancelledFile = pendingMutativeCommand.filepath;
    pendingMutativeCommand = null;
    confirmBox.style.display = 'none';
    setLog(`Aksi ${cancelledAction} pada "${cancelledFile}" dibatalkan.`);
    deliverResultText(`[Bridge Info]: Aksi ${cancelledAction} pada file "${cancelledFile}" dibatalkan oleh pengguna.`, false, { filename: 'bridge-info.txt' });
  });

  addTrackedListener(document.getElementById('btn-run-now'), 'click', () => {
    if (!isContextValid()) { cleanupInvalidContext(); return; }
    try {
      const cmd = extractLatestCommand();
      if (!cmd) {
        setLog('Tidak ada blok perintah JSON ditemukan pada respons AI.');
        return;
      }
      autoTurns = 0;
      resetLoopGuard();
      executeCommandPayload(cmd);
    } catch (e) {
      setLog(`JSON perintah tidak valid: ${e.message}`);
    }
  });

  addTrackedListener(document.getElementById('btn-copy-cmd'), 'click', async () => {
    if (!isContextValid()) { cleanupInvalidContext(); return; }
    try {
      const cmd = extractLatestCommand();
      if (!cmd) {
        setLog('Tidak ada blok perintah JSON ditemukan.');
        return;
      }
      const copied = await copyToClipboard(JSON.stringify(cmd, null, 2));
      setLog(copied ? 'JSON perintah disalin ke clipboard.' : 'Gagal menyalin JSON perintah.');
    } catch (e) {
      setLog(`JSON perintah tidak valid: ${e.message}`);
    }
  });

  function createBridgeObserver() {
    return new MutationObserver(() => {
      if (!isContextValid()) {
        cleanupInvalidContext();
        return;
      }
      handleUrlChangeIfAny();
      if (isTornDown) return;
      if (!isContextVerifiedForCurrentUrl || !isCurrentUrlBoundOrActivated()) {
        removeAllDockPanels();
        return;
      }
      ensurePanelMounted();
      const activeExecMode = getEffectiveExecutionMode();
      if (workflowMode === 'build') {
        executionMode = activeExecMode;
      }
      if (activeExecMode !== 'auto') return;
      try {
        const cmd = extractLatestCommand();
        if (!cmd) return;
        if (workflowMode !== 'build' && !READ_ONLY_ACTIONS.has(cmd.action)) return;
        const sig = JSON.stringify(cmd);
        if (sig === lastProcessedSignature) return;

        if (sig !== lastObservedDebounceSig) {
          lastObservedDebounceSig = sig;
          setLog(`Jeda terdeteksi pada ${cmd.action}; menunggu 1.5s stabil...`);
        }

        clearTimeout(window.__bridgeAutoTimer);
        window.__bridgeAutoTimer = setTimeout(() => {
          if (!isContextValid()) {
            cleanupInvalidContext();
            return;
          }
          const latestCmd = extractLatestCommand();
          if (!latestCmd) return;
          if (workflowMode !== 'build' && !READ_ONLY_ACTIONS.has(latestCmd.action)) return;
          const latestSig = JSON.stringify(latestCmd);
          if (latestSig === lastProcessedSignature) return;
          lastProcessedSignature = latestSig;
          lastObservedDebounceSig = '';
          executeCommandPayload(latestCmd);
        }, 1500);
      } catch {
        // Abaikan saat streaming belum selesai
      }
    });
  }

  seedTimerId = setTimeout(seedExistingCommandSignature, 600);
  ensureRuntimeActive();
  refreshStatus();
})();