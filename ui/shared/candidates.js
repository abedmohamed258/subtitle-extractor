/**
 * ui/shared/candidates.js — ثوابت تسمية المرشّحين وبناء شاراتهم بين اللوحة والنافذة المنبثقة.
 */

import { escapeHtml } from './dom.js';

export const KIND_LABEL = {
  hls: 'فيديو (جودات)',
  dash: 'بث فيديو',
  media: 'فيديو',
  subtitle: 'ترجمة',
  json: 'نص ترجمة',
  other: 'أخرى',
};

export const LEVEL_LABEL = {
  'dom-tracks': 'ترجمة مدمجة في المشغّل',
  'sniffed-subs': 'ترجمة الدرس التلقائية',
  'hls-subs': 'ترجمة البث المتعدد',
  'yt-watch': 'ترجمة فيديو YouTube',
  'platform-api': 'ترجمة المنصة',
};

export function candBadges(c, groupCount = 0) {
  const w = Number(c.meta && c.meta.width) || 0;
  const h = Number(c.meta && c.meta.height) || 0;
  const badges = [
    `<span class="badge-kind k-${escapeHtml(c.kind)}">${KIND_LABEL[c.kind] ? escapeHtml(KIND_LABEL[c.kind]) : escapeHtml(c.kind)}</span>`,
  ];
  if (c.drmSuspected) badges.push('<span class="chip chip-danger"><bdi>DRM</bdi></span>');
  if (c.source === 'track') badges.push('<span class="chip">ترجمة مدمجة</span>');
  if (c.source === 'embed') badges.push('<span class="chip"><bdi>YouTube</bdi></span>');
  if (c.source === 'iframe') badges.push('<span class="chip">مشغّل مدمج</span>');
  if (w && h) badges.push(`<span class="chip"><bdi dir="ltr">${w}×${h}</bdi></span>`);
  if (c.meta && c.meta.lang) badges.push(`<span class="chip"><bdi>${escapeHtml(c.meta.lang)}</bdi></span>`);
  if (c.hasBody) badges.push('<span class="chip chip-ok">جاهز</span>');
  if (groupCount > 1) badges.push(`<span class="chip">${groupCount} مصادر</span>`);
  return badges;
}
