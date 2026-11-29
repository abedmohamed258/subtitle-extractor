import os
#!/usr/bin/env python3
"""التحقق من دفتر Colab: JSON سليم + كل خلية كود تُترجم نحوياً (بعد تحويل سطور الشيل إلى pass)."""
import ast
import json
import sys

PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'colab', 'Whisper_T4_Subtitles.ipynb')

def compile_cell(src):
    lines = []
    for line in src.split("\n"):
        stripped = line.lstrip()
        if stripped.startswith("!") or stripped.startswith("%"):
            indent = line[: len(line) - len(stripped)]
            lines.append(indent + "pass  # shell-magic")
        else:
            lines.append(line)
    return ast.compile if False else ast.parse("\n".join(lines), mode="exec")

def main():
    with open(PATH, "r", encoding="utf-8") as f:
        nb = json.load(f)

    code_cells = [c for c in nb["cells"] if c["cell_type"] == "code"]
    md_cells = [c for c in nb["cells"] if c["cell_type"] == "markdown"]
    assert code_cells, "لا توجد خلايا كود"
    assert md_cells, "لا توجد خلايا شرح"

    for i, cell in enumerate(code_cells):
        src = "".join(cell["source"])
        try:
            compile_cell(src)
        except SyntaxError as e:
            print(f"FAIL: خلية الكود {i + 1} تحتوي خطأ نحوياً: {e}")
            sys.exit(1)

    # فحوص جوهرية للمضمون
    all_src = "\n".join("".join(c["source"]) for c in code_cells)
    all_md = "\n".join("".join(c["source"]) for c in md_cells)
    required = [
        "faster_whisper",
        "WhisperModel",
        "large-v3",
        "large-v3-turbo",
        "vad_filter=True",
        "beam_size=5",
        "word_timestamps=True",
        "initial_prompt",
        "T4",
        "yt-dlp",
        "User-Agent",
    ]
    for token in required:
        assert token in all_src or token in all_md, f"عنصر مفقود من الدفتر: {token}"

    assert "job.json" in all_src or "job_json" in all_src, "لا يوجد دعم لملف subextract_job.json"
    print(f"PASS: الدفتر سالم ({len(code_cells)} خلية كود، {len(md_cells)} خلية شرح)")

if __name__ == "__main__":
    main()
