"""Run from repo root with ac.5 and original DualSubs v1.7.5 assets in the working directory."""
from pathlib import Path
from hashlib import sha256
out=Path("testing/hbo-r1")
out.mkdir(parents=True,exist_ok=True)
def read(name, digest):
    data=Path(name).read_bytes()
    if sha256(data).hexdigest()!=digest: raise ValueError(name)
    return data.decode()
def once(s,old,new):
    if s.count(old)!=1: raise ValueError(old)
    return s.replace(old,new)
m='Manifest.response.bundle.js'
c='Composite.Subtitles.response.bundle.js'
a=read(m,'708b655f39b89a4bb469731aeba20d77f7972c66598a83ac6cb3e06b44479971')
b=read(c,'5929a9af89baf763775d642e002f91ce51f76ebe68f70e397d546e1f4cb8020d')
plugin=read('AC-forever.plugin','27b8d9433f3f2ee141d4d31c0c8edcc2d7237e26460c74ca99b14711eeecf67e')
a=once(a,'o?.forEach(t=>{let o=e.findIndex','o?.forEach((t,_idx,_src)=>{let o=e.findIndex')
a=once(a,'case"Apple":case"Max":t?.OPTION.CHARACTERISTICS===e?.OPTION.CHARACTERISTICS&&',r'''case"Apple":case"Max":(t?.OPTION.CHARACTERISTICS===e?.OPTION.CHARACTERISTICS||(this.platform==="Max"&&_src.length===1&&i.length===1&&/^(en|eng)(?:[- ]|$)/i.test(t.OPTION.LANGUAGE)&&/^(zh|cmn|zho)(?:-|$)/i.test(e.OPTION.LANGUAGE)&&t.OPTION["GROUP-ID"]&&t.OPTION.URI&&e.OPTION.URI&&(/public\.accessibility\.transcribes-spoken-dialog/i.test(t.OPTION.CHARACTERISTICS??"")||/\b(CC|SDH)\b/i.test(t.OPTION.NAME??""))))&&''')
b=once(b,'case 1:{log("长度为 1");let a={url:n[0],headers:e.headers};l.push(a);','case 1:{a.info("长度为 1");l.push({url:n[0],headers:e.headers});')
b=once(b,'Position:"Reverse",Offset:0','Position:"Forward",Offset:0')
a=once(a,'Position:"Reverse",Offset:0','Position:"Forward",Offset:0')
for name,code in [(m,a),(c,b)]:
    (out/name).write_text('// AC HBO R1 - modified DualSubs Universal v1.7.5, Apache-2.0\n'+code)
