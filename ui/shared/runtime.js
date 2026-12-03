/**
 * ui/shared/runtime.js — المراسلة مع عامل الخدمة ومنفذ اللوحة مع إعادة اتصال آلي عند الاستيقاظ.
 */

export const IS_EXT = typeof chrome !== 'undefined' && Boolean(chrome.runtime && chrome.runtime.id);

export function swSend(msg, tabId = null) {
  if (!IS_EXT) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const payload = tabId != null && msg.tabId == null ? { ...msg, tabId } : msg;
      chrome.runtime.sendMessage(payload, (res) => {
        void chrome.runtime.lastError;
        resolve(res || null);
      });
    } catch {
      resolve(null);
    }
  });
}

export function connectPanelPort(tabId, onPush) {
  if (!IS_EXT || tabId == null) return () => {};
  let port = null;
  let pingIv = null;
  let reconnectTimer = null;
  let closed = false;
  let attempt = 0;

  const stopPing = () => {
    if (pingIv) { clearInterval(pingIv); pingIv = null; }
  };

  const connect = () => {
    if (closed) return;
    try {
      port = chrome.runtime.connect({ name: 'panel:' + tabId });
      attempt = 0;
      port.onMessage.addListener((m) => {
        if (m && m.type === 'panel-push' && m.msg) onPush(m.msg);
      });
      port.onDisconnect.addListener(() => {
        stopPing();
        port = null;
        if (!closed && document.visibilityState === 'visible') {
          const wait = Math.min(8000, 1000 * Math.pow(2, attempt++));
          reconnectTimer = setTimeout(connect, wait);
        }
      });
      stopPing();
      pingIv = setInterval(() => {
        try { if (port) port.postMessage({ t: Date.now() }); } catch { stopPing(); }
      }, 25000);
    } catch { /* خارج الامتداد */ }
  };

  const cleanup = () => {
    closed = true;
    stopPing();
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
    try { if (port) port.disconnect(); } catch { /* تجاهل */ }
  };

  window.addEventListener('pagehide', cleanup);
  connect();
  return cleanup;
}
