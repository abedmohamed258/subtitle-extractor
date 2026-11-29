/**
 * background/rules_engine.js — قواعد declarativeNetRequest الديناميكية (session).
 *
 * لماذا قواعد وقت التشغيل بدل ملف ثابت؟ لأن إعادة كتابة User-Agent يجب أن تحدث
 * فقط عندما يكون المستخدم فعليًا على Linux — قاعدة ثابتة ستزوّر نظام التشغيل
 * لمستخدمي Windows/macOS أيضًا وتسبب انحرافًا في البصمة بلا مبرر.
 *
 * القواعد:
 *  - لكل نطاق من المنصات الست: إعادة كتابة User-Agent + sec-ch-ua-platform
 *    (+ mobile + platform-version) إلى نظير Windows، مع الحفاظ على إصدار
 *    Chrome الحقيقي المستخرج من navigator.userAgent الفعلي.
 *  - قواعد مؤقتة (id >= 9000) لنطاقات CDN أثناء تنزيل فيديو من مصدر خارجي،
 *    تُزال فور انتهاء التنزيل.
 *
 * ملاحظة صلاحيات: تعديل ترويسات طلب ما يتطلب صلاحية مضيف على عنوانه؛
 * لذلك تُفعَّل قواعد CDN فقط بعد منح صلاحية النطاق الاختيارية من اللوحة.
 */

import { PLATFORM_DOMAINS } from '../core/constants.js';
import { toWindowsUA } from '../core/classify.js';

const SITE_RULE_BASE = 100;
const TEMP_RULE_BASE = 9000;

function isLinuxRuntime() {
  const ua = navigator.userAgent || '';
  return /linux/i.test(navigator.platform || '') && !/android/i.test(ua);
}

function windowsHeaders() {
  const ua = toWindowsUA(navigator.userAgent || '');
  return [
    { header: 'User-Agent', operation: 'set', value: ua },
    { header: 'sec-ch-ua-platform', operation: 'set', value: '"Windows"' },
    { header: 'sec-ch-ua-mobile', operation: 'set', value: '?0' },
    { header: 'sec-ch-ua-platform-version', operation: 'set', value: '15.0.0.0' },
  ];
}

/** مزامنة القواعد مع بيئة التشغيل الحالية. تُستدعى عند إقلاع الخدمة. */
export async function syncSessionRules() {
  const dnr = chrome.declarativeNetRequest;
  const current = await dnr.getSessionRules();
  const persistentTemp = current.filter((r) => r.id >= TEMP_RULE_BASE).map((r) => r.id);
  const siteIds = current.filter((r) => r.id >= SITE_RULE_BASE && r.id < TEMP_RULE_BASE).map((r) => r.id);

  const { settings: _st } = await chrome.storage.local.get(['settings']);
  if (!isLinuxRuntime() || !(_st && _st.compatMode === true)) { // وضع التوافق معطّل افتراضيًا
    // على Windows/macOS لا حاجة لأي تمويه — نزيل قواعد المنصات فقط ونُبقي المؤقتة قيد إدارتها.
    if (siteIds.length) await dnr.updateSessionRules({ removeRuleIds: siteIds });
    return { active: false, siteRules: 0, tempRules: persistentTemp.length };
  }

  const rules = PLATFORM_DOMAINS.map((d, i) => ({
    id: SITE_RULE_BASE + i,
    priority: 1,
    condition: { requestDomains: [d] },
    action: { type: 'modifyHeaders', requestHeaders: windowsHeaders() },
  }));

  await dnr.updateSessionRules({ removeRuleIds: siteIds, addRules: rules });
  return { active: true, siteRules: rules.length, tempRules: persistentTemp.length };
}

let tempRuleSeq = 0;

/** إضافة قاعدة UA مؤقتة لنطاق CDN واحد (بعد منح صلاحية المضيف). معرّفات تصاعدية تمنع التصادم. */
export async function addTempDomainRule(domain) {
  return null; // v1.1: معطّل
  // eslint-disable-next-line no-unreachable
  const dnr = chrome.declarativeNetRequest;
  const current = await dnr.getSessionRules();
  const existing = current.find(
    (r) => r.id >= TEMP_RULE_BASE && r.condition && r.condition.requestDomains && r.condition.requestDomains.includes(domain)
  );
  if (existing) return existing.id;
  const maxId = current.reduce((m, r) => Math.max(m, r.id || 0), TEMP_RULE_BASE - 1);
  const id = Math.max(TEMP_RULE_BASE + tempRuleSeq++, maxId + 1);
  const rule = {
    id,
    priority: 2,
    condition: { requestDomains: [domain] },
    action: { type: 'modifyHeaders', requestHeaders: windowsHeaders() },
  };
  await dnr.updateSessionRules({ addRules: [rule] });
  return id;
}

/** إزالة كل قواعد CDN المؤقتة. */
export async function clearTempDomainRules() {
  const dnr = chrome.declarativeNetRequest;
  const current = await dnr.getSessionRules();
  const ids = current.filter((r) => r.id >= TEMP_RULE_BASE).map((r) => r.id);
  if (ids.length) await dnr.updateSessionRules({ removeRuleIds: ids });
  return ids.length;
}
