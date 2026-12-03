/**
 * background/keepalive.js — إبقاء عامل الخدمة (MV3 Service Worker) حيًا أثناء المهام الطويلة.
 */

let keepAliveTimer = null;
let activeJobs = 0;

export function startKeepAlive() {
  activeJobs++;
  if (keepAliveTimer) return;
  keepAliveTimer = setInterval(() => {
    chrome.runtime.getPlatformInfo(() => void chrome.runtime.lastError);
  }, 15000);
}

export function stopKeepAlive() {
  activeJobs = Math.max(0, activeJobs - 1);
  if (activeJobs === 0 && keepAliveTimer) {
    clearInterval(keepAliveTimer);
    keepAliveTimer = null;
  }
}
