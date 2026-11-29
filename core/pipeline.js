/**
 * core/pipeline.js — خط أنابيب الاستخراج متعدد المستويات.
 * كل مستوى: { id, label, run(ctx) } ويُرجع { cues, tracks?, meta? } أو null.
 * المستويات تعمل بالترتيب، وأول مستوى يُرجع مؤقتات يفوز، والبقية تُسجَّل في الأثر.
 * نقية تمامًا: قابلة للاختبار في Node بمستويات وهمية.
 */

export function createPipeline(levels) {
  if (!Array.isArray(levels) || levels.length === 0) {
    throw new Error('createPipeline يتطلب مصفوفة مستويات غير فارغة');
  }
  return {
    levels: levels.slice(),
    async run(ctx, hooks = {}) {
      const trace = [];
      for (const level of this.levels) {
        const entry = { id: level.id, label: level.label, ok: false, ms: 0, meta: null, error: null };
        const t0 = Date.now();
        try {
          const res = await level.run(ctx);
          entry.ms = Date.now() - t0;
          if (res && Array.isArray(res.cues) && res.cues.length > 0) {
            entry.ok = true;
            entry.meta = res.meta || null;
            trace.push(entry);
            if (hooks.onLevel) hooks.onLevel(entry, true);
            return { cues: res.cues, tracks: res.tracks || [], meta: res.meta || null, source: level.id, trace };
          }
          entry.meta = res?.meta || null;
          if (hooks.onLevel) hooks.onLevel(entry, false);
        } catch (err) {
          entry.ms = Date.now() - t0;
          entry.error = err && err.message ? String(err.message) : String(err);
          if (hooks.onLevel) hooks.onLevel(entry, false);
        }
        trace.push(entry);
      }
      return { cues: [], tracks: [], meta: null, source: null, trace };
    },
  };
}
