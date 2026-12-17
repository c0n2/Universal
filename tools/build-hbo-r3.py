from pathlib import Path
from hashlib import sha256
out=Path("testing/hbo-r3")
out.mkdir(exist_ok=True)
for name in ["Manifest","Composite.Subtitles","Translate"]:
    path=name+".response.bundle.js"
    if name=="Translate":
        data=Path("translate.js").read_bytes() # DualSubs Universal v1.7.5 Translate.response.bundle.js
        assert sha256(data).hexdigest()=="3289e75916b05b4700a0394b3dd03f458a68e3806adc3ab3526f45d59d85ba4b"
        code=data.decode()
    else:
        code=Path("testing/hbo-r1",path).read_text()
    old=r'case/pro?d\.media\.(h264\.io|max\.com)/i.test(e):t="Max"'
    assert code.count(old)==1
    code=code.replace(old,r'case/(?:pro?d\.media\.(h264\.io|max\.com)|\.e\.hbo(?::443)?\/)/i.test(e):t="Max"')
    if name!="Translate":
        code=Path("tools/hbo-probe-r3.js").read_text().replace("/*BUNDLE*/",code)
    (out/path).write_text("// AC HBO R3 adds edge CDN support to DualSubs v1.7.5 - Apache-2.0\n"+code)
