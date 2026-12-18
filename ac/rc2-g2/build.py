"""从 RC2 Google 生成 G2 诊断版。 / Generate G2 profiles from RC2 Google."""
from pathlib import Path

out = Path(__file__).resolve().parent
old = out.parent / "rc2-tv"
pin = "d4c0d99dc8c6943953bc3f6445d2e32a8ff01c32"
previous = "5331c6359bece667671fb2d928f6e60faf044da9/ac/rc2-tv/"
for client in ["loon","compat"]:
    filename = f"HBO.Google.{client}.js"
    source = (old / filename).read_text().replace("AC.TV13G.", "AC.TV13G2.")
    start = source.index("		const hasChinese = lines.some(")
    end = source.index("		const tracks = []",start)
    source = source[:start] + "		let hasChinese = false;\n" + source[end:]
    anchor = '			if (a.TYPE !== "SUBTITLES"'
    source = source.replace(anchor, r'''			// 排除强制片段和地址中的误匹配。即使完整中文轨暂时不能读取，也保留其优先级。
			// Exclude forced snippets and URI false positives. Keep unavailable full Chinese tracks authoritative.
			if (a.TYPE==="SUBTITLES" && a.FORCED!=="YES" &&
				(/^(?:zh|cmn|chi|zho)(?:[-_ ]|$)/i.test(a.LANGUAGE||"")||/Chinese|中文|简体|繁體/i.test(a.NAME||"")))hasChinese=true;
''' + anchor)
    start = source.index('		if (!save(lang, own, index, parsed))')
    end = source.index('		if (other.session !== session || !other.files.length)',start)
    block = (out / "google.js.in").read_text()
    if client == "compat":
        block = block.replace("timeout: timeoutMs", "timeout: Math.ceil(timeoutMs / 1000)")
    source = source[:start]+block+'		if (!save(lang, own, index, parsed)) return send("F");\n'+source[end:]
    source = source.replace('const payload = !best ? value : lang === "E"', '''const mark=!best && (prefix==="--" || (lang==="E" && ["ST","SG","S0","S","M","F","P","J","X"].includes(code)));
				const payload = !best ? (mark?"[G2 "+code+"] ":"")+value : lang === "E"''')
    assert "const mark=" in source and "hasChinese=true" in source and source.count("translate.googleapis.com")==1
    (out/filename).write_text(source)
for ext in ["plugin","srmodule","stoverride"]:
    stem = "AC-Universal-TV-RC2-Google"
    profile = (old / (stem+"."+ext)).read_text()
    assert profile.count(previous)==(1 if ext=="stoverride" else 2)
    profile = profile.replace(previous, pin+"/ac/rc2-g2/").replace("TV RC2-Google", "TV RC2-Google G2").replace("AC-HBO-RC2-Google","AC-HBO-RC2-G2")
    if ext=="stoverride":
        parts = profile.split("  - match:")
        parts = [p.replace("timeout: 4","timeout: 8") if "name: AC-HBO-RC2-G2" in p and "(?:web)?vtt" in p else p for p in parts]
        profile = "  - match:".join(parts)
        assert profile.count("timeout: 8")==1
    else:
        profile = "".join(line.replace("timeout=4","timeout=8") if "AC-HBO-RC2-G2-VTT" in line else line for line in profile.splitlines(True))
        assert profile.count("timeout=8")==1
    (out / (stem+"-G2."+ext)).write_text(profile)
