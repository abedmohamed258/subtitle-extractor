/**
 * core/models.js — مصفوفة الاختيار الذكي لنماذج Whisper حسب لغة المحاضرة.
 * نقية تمامًا: تُستخدم من الإضافة (اقتراح النموذج) ومن دفتر Colab نفسه (منطق مطابق).
 * أي تعديل هنا يجب أن ينعكس في colab/Whisper_T4_Subtitles.ipynb.
 */

export const MODEL_MATRIX = {
  ar: {
    accurate: 'large-v3',
    fast: 'large-v3-turbo',
    note: 'large-v3 هو الأفضل موثوقيةً للفصحى واللهجات (بما فيها المصرية) على T4 مع float16. large-v3-turbo أسرع بنحو 4-8 مرات بدقة قريبة جدًا.',
  },
  en: {
    accurate: 'large-v3',
    fast: 'large-v3-turbo',
    note: 'للإنجليزية large-v3-turbo يقدم توازنًا ممتازًا بين السرعة والدقة على T4؛ استخدم large-v3 عند الحاجة لأقصى دقة (مصطلحات تقنية كثيفة).',
  },
  auto: {
    accurate: 'large-v3',
    fast: 'large-v3-turbo',
    note: 'الكشف التلقائي عن اللغة يعتمد على أول 30 ثانية؛ إذا كانت المحاضرة مختلطة (عربي/إنجليزي) ثبّت اللغة يدويًا.',
  },
};

/** سلسلة التنزيل عند نفاد ذاكرة T4 (نادر مع large-v3 float16 ~10GB). */
export const VRAM_FALLBACK = ['large-v3', 'large-v3-turbo', 'medium', 'small'];

/**
 * اقتراح نموذج.
 * @param {string} lang ar | en | auto
 * @param {string} pref accurate | fast
 * @param {number} vramGB ذاكرة GPU المتاحة بالجيجابايت (T4 = 15)
 */
export function suggestModel(lang, pref = 'accurate', vramGB = 15) {
  const key = MODEL_MATRIX[lang] ? lang : 'auto';
  const row = MODEL_MATRIX[key];
  let model = row[pref === 'fast' ? 'fast' : 'accurate'];
  let downgraded = false;
  if (isFinite(vramGB) && vramGB < 10) {
    // أقل من T4 (مثل GPU مشترك أو CPU): ننزل درجة أو درجتين
    model = vramGB < 6 ? 'small' : 'medium';
    downgraded = true;
  }
  return {
    lang: key,
    pref,
    model,
    downgraded,
    rationale: row.note + (downgraded ? ' (تم التنزيل تلقائيًا بسبب محدودية الذاكرة).' : ''),
  };
}

/** Prompt ابتدائي يوجّه الإملاء نحو الصيغة القياسية (يحسّن جودة العربية كثيرًا). */
export const INITIAL_PROMPTS = {
  ar: 'هذا درس تعليمي باللغة العربية بأسلوب واضح، مع التزام الإملاء العربي الصحيح وعلامات الترقيم.',
  en: 'This is an educational lecture delivered in clear spoken English.',
  auto: '',
};

/** إعدادات Transcribe الموصى بها لكل لغة (faster-whisper). */
export const TRANSCRIBE_PARAMS = {
  vad_filter: true,
  beam_size: 5,
  word_timestamps: true,
  condition_on_previous_text: true,
};
