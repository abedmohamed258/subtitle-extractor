import fs from 'node:fs';
import * as F from '../../core/format.js';
const tr = Object.values(JSON.parse(fs.readFileSync(process.argv[2] || '/tmp/build/tr.json', 'utf8')));
let bad = 0, n = 0;
for (const v of tr) {
  const cues = v.segs.map((s, i, a) => { const p = (x) => x.split(':').reduce((t, y) => t * 60 + Number(y), 0); const st = p(s.ts); const nx = a[i + 1] ? p(a[i + 1].ts) : st + 5; return { start: st, end: Math.max(nx, st + 1), text: s.text }; });
  const cl = F.cleanCues(cues);
  const outs = { vtt: F.cuesToVtt(cl), srt: F.cuesToSrt ? F.cuesToSrt(cl) : null, txt: F.cuesToTxt ? F.cuesToTxt(cl) : null, md: F.cuesToMarkdown(cl, v.title, { level: 1 }) };
  n++;
  const prob = [];
  for (const [k, o] of Object.entries(outs)) { if (o == null) continue; if (/undefined|NaN|\[object/.test(o)) prob.push(k + ':bad-token'); if (!o.includes(cl[0].text.slice(0, 10))) prob.push(k + ':missing-text'); }
  const rt = F.parseVtt(outs.vtt); if (rt.length !== cl.length) prob.push('vtt-roundtrip ' + rt.length + '/' + cl.length);
  for (let i = 1; i < cl.length; i++) if (cl[i].start < cl[i - 1].start) { prob.push('non-monotonic'); break; }
  if (outs.srt) { const rs = F.parseSrt(outs.srt); if (rs.length !== cl.length) prob.push('srt-roundtrip ' + rs.length + '/' + cl.length); }
  if (prob.length) { bad++; if (bad < 6) console.log(v.id, prob.join(',')); }
}
console.log('lessons', n, 'with problems', bad);
