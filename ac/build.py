"""Build AC profiles from pinned release assets and the verified R3 branch."""
from pathlib import Path
from hashlib import sha256
from urllib.request import urlopen
import os, re

out = Path(__file__).resolve().parent
old = "https://raw.githubusercontent.com/c0n2/Universal/a729eef05127c0a0fd305605e6c8757e5709b07f/testing/"
release = "https://github.com/DualSubs/Universal/releases/download/v1.8.4/"
def read(path, digest):
    """校验输入文件 / Verify each input before use."""
    url = release + path[9:] if path.startswith("upstream/") else old + path[8:]
    data = Path(path).read_bytes() if os.getenv("AC_LOCAL") else urlopen(url, timeout=40).read()
    if sha256(data).hexdigest()!=digest:
        raise ValueError(path)
    return data.decode()

inputs = {
    "upstream/DualSubs.Universal.plugin": "2222b8107356d6ea519f38f5f66b388a6fc79fac93738c9b4fb8079c1c702092",
    "upstream/DualSubs.Universal.srmodule": "73277fda3b7056a9b521718f24586cbd322de7d6354045ad2298c47be4cf63c0",
    "testing/hbo-r3/AC-HBO-R3.plugin": "c1ee054a13815c1569d0e7ceb1903d7525ac94a3a6d32fa9fe7f35af9e3dc520",
    "testing/hbo-r3/AC-HBO-R3.srmodule": "e01d6e8d731206a5dcd983c7592334d43c5626711c2660fc95b39c2cdf1241e6",
    "testing/hbo-r3/Composite.Subtitles.response.bundle.js": "b8246b7be56439e1658279c3f89ed506b454e6a5bba0bb63961e3a9d22b3528d",
    "testing/hbo-r3/Manifest.response.bundle.js": "e038999edf58c9b5383f4fc7ba9fbea580b72f5b93ca35380ef5272a7a3d4f77",
    "testing/hbo-r3/Translate.response.bundle.js": "874d4a93716d2cc562b403af71a7f3f1de1dfec89d6eab2ca1062bbf84bd15c4",
    "testing/hbo-r1/AC-HBO-R1.plugin": "5225e113442ec44b0ddbd181dc28bb11079828c45a5e1d7efa6be81ad82af317",
    "testing/hbo-r1/AC-HBO-R1.srmodule": "5f6b4d52ebe859773c04f92cb4c82068c4e8c94ef1fabd57795fb9e8aacc4976",
}
for path, digest in inputs.items():
    if not path.endswith(".js"):
        continue
    code = read(path,digest)
    if "Translate" not in path:
        code = code[:code.index("  const cdn=")] + code[code.index("  const original ="):]
        code = code[:code.index("  if(!hls")] + """  if ((!hls && !vtt) || (vtt && mode !== "O") || (hls && !master && mode === "-")) return finish({});
""" + code[code.index("  const headers="):]
        code = code[:code.index("    if(typeof out")] + """    if (typeof out !== "string") return finish({});
""" + code[code.index("    finish(out==="):]
        code = code.replace('emit(stage+detail+" error");','').replace('finish, report','finish').replace('$done, msg=>console.log(msg)','$done')
        assert 'AC-HBO-R3' not in code and 'emit(' not in code and 'trace(' not in code
    (out/Path(path).name).write_text(code)

pin = "https://raw.githubusercontent.com/c0n2/Universal/8db2bd831eb1a3b3de0e8d96ae4a633186fecb91/ac/"
for ext in ("plugin","srmodule"):
    source, disney, hbo = [read(p,inputs[p]).splitlines() for p in
        ("upstream/DualSubs.Universal."+ext,"testing/hbo-r1/AC-HBO-R1."+ext,"testing/hbo-r3/AC-HBO-R3."+ext)]
    d = [l.replace("(cbcs|ctr|unenc|una-cbcs)", "(cbcs|ctr|unenc|una-cbcs|una-ctr)") for l in disney if r"\/disney\/" in l]
    h = [re.sub(r"https://raw\.githubusercontent\.com/c0n2/Universal/[a-f0-9]+/testing/hbo-r3/",pin,l).replace("AC-HBO-R3-","AC-HBO-") for l in hbo if "script-path=" in l]
    assert len(d)==(5 if ext=="plugin" else 4) and len(h)==3 and all(pin in l for l in h)
    final=[]
    for line in source:
        if line.startswith("#!name"):
            line="#!name = AC forever 1.8.4 RC1"
        if r"\/disney\/" in line:
            final.extend(d)
            d=[]
            continue
        if re.search(r"DualSubs\.(?:HBO)?Max\.",line):
            final.extend(h)
            h=[]
            continue
        if line.startswith("force-http-engine-hosts"):
            line+=", "+next(x for x in hbo if x.startswith("force-http-engine-hosts")).split("%APPEND% ")[1]
        if line.startswith("Position ="):
            line=line.replace('"Reverse","Forward"','"Forward","Reverse"')
        final.append(line)
    assert not d and not h
    (out/("AC-Universal-RC1."+ext)).write_text("\n".join(final)+"\n")
