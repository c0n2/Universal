from pathlib import Path
out=Path("testing/hbo-r2")
out.mkdir(exist_ok=True)
for name in ["Manifest","Composite.Subtitles"]:
    path=name+".response.bundle.js"
    code=Path("testing/hbo-r1",path).read_text()
    (out/path).write_text(Path("tools/hbo-probe.js").read_text().replace("/*BUNDLE*/",code))
