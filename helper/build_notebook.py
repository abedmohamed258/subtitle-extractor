import json,re
src=open("transcribe.py",encoding="utf-8").read()
fmt=src[src.index("def ts("):src.index("def main(")].rstrip()+"\n"
def md(t):return {"cell_type":"markdown","metadata":{},"source":t.splitlines(True)}
def code(t):return {"cell_type":"code","metadata":{},"execution_count":None,"outputs":[],"source":t.splitlines(True)}
c=[md("""# محوّل الصوت/الفيديو إلى ترجمة (Whisper) — للدراسة الشخصية
ارفع **ملفات تملكها بشكل مشروع** فقط (تسجيلك الشخصي، ملف أعطاه لك المدرّس، محاضرة بدون حماية DRM).
الأداة لا تدخل أي موقع ولا تسجّل تشغيلاً محمياً ولا تفك أي حماية.

**الخطوات:** 1) من القائمة: Runtime ← Change runtime type ← **T4 GPU**. 2) شغّل الخلايا بالترتيب. 3) ارفع الملفات، وسيتم تنزيل ملف zip فيه SRT وVTT وTXT وMD."""),
code("!pip -q install faster-whisper"),
code('''MODEL = "large-v3"   # أدق للعربية. لو بطيء جداً جرّب "medium" أو "small"
LANG = "ar"          # "ar" عربي، "en" إنجليزي، أو None للاكتشاف التلقائي'''),
code(fmt),
code('''import os, zipfile, shutil
from google.colab import files
from faster_whisper import WhisperModel
import torch
dev = "cuda" if torch.cuda.is_available() else "cpu"
if dev == "cpu": print("تنبيه: لا يوجد GPU، سيكون بطيئاً. فعّل T4 من Runtime.")
model = WhisperModel(MODEL, device=dev, compute_type="float16" if dev == "cuda" else "int8")
up = files.upload()
os.makedirs("out", exist_ok=True)
for name in up:
    it, info = model.transcribe(name, language=LANG, vad_filter=True)
    segs = [(s.start, s.end, s.text.strip()) for s in it if s.text.strip()]
    if not segs:
        print("لا يوجد كلام أو الملف غير مقروء:", name); continue
    base = os.path.splitext(os.path.basename(name))[0]
    for ext, body in (("srt", to_srt(segs)), ("vtt", to_vtt(segs)), ("txt", to_txt(segs)), ("md", to_md(segs, base))):
        open(os.path.join("out", base + "." + ext), "w", encoding="utf-8").write(body)
    print("تم:", name, "| اللغة:", info.language, "| المقاطع:", len(segs))
shutil.make_archive("subtitles", "zip", "out")
files.download("subtitles.zip")''')]
nb={"nbformat":4,"nbformat_minor":5,"metadata":{"colab":{"provenance":[]},"accelerator":"GPU","kernelspec":{"name":"python3","display_name":"Python 3"}},"cells":c}
json.dump(nb,open("transcribe_colab.ipynb","w",encoding="utf-8"),ensure_ascii=False,indent=1)
