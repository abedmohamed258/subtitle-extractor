#!/usr/bin/env python3
"""التحقق من دفاتر Colab: JSON سليم + ترجمة نحوية لكل خلية كود + فحص المتطلبات."""

import ast
import json
import os
import sys

COLAB_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "colab")

NOTEBOOKS = {
    "Whisper_T4_Subtitles.ipynb": [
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
        "job_json",
    ],
    "Whisper_Audio_To_Subtitles.ipynb": [
        "faster_whisper",
        "WhisperModel",
        "large-v3",
        "T4",
        "to_srt",
        "to_vtt",
        "to_txt",
        "to_md",
    ],
}


def compile_cell(src):
    lines = []
    for line in src.split("\n"):
        stripped = line.lstrip()
        if stripped.startswith("!") or stripped.startswith("%"):
            indent = line[: len(line) - len(stripped)]
            lines.append(indent + "pass  # shell-magic")
        else:
            lines.append(line)
    return ast.parse("\n".join(lines), mode="exec")


def validate_one(filename, required_tokens):
    path = os.path.join(COLAB_DIR, filename)
    with open(path, "r", encoding="utf-8") as f:
        nb = json.load(f)

    code_cells = [c for c in nb["cells"] if c["cell_type"] == "code"]
    md_cells = [c for c in nb["cells"] if c["cell_type"] == "markdown"]
    assert code_cells, f"{filename}: لا توجد خلايا كود"
    assert md_cells, f"{filename}: لا توجد خلايا شرح"

    for i, cell in enumerate(code_cells):
        try:
            compile_cell("".join(cell["source"]))
        except SyntaxError as e:
            print(f"FAIL: {filename} خلية {i + 1}: {e}")
            sys.exit(1)

    haystack = "\n".join("".join(c["source"]) for c in code_cells + md_cells)
    for token in required_tokens:
        assert token in haystack, f"{filename}: عنصر مفقود: {token}"
    return len(code_cells), len(md_cells)


def main():
    summary = []
    for name, tokens in NOTEBOOKS.items():
        c, m = validate_one(name, tokens)
        summary.append(f"{name} ({c} كود، {m} شرح)")
    print("PASS:", " | ".join(summary))


if __name__ == "__main__":
    main()
