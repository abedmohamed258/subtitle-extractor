import transcribe as t
segs=[(0,1.5,"a"),(125,126.2,"b")]
assert t.ts(3661.5,True)=="01:01:01,500"
assert "00:00:00,000 --> 00:00:01,500" in t.to_srt(segs)
assert t.to_vtt(segs).startswith("WEBVTT")
assert "## 00:02" in t.to_md(segs,"x")
print("ok")
