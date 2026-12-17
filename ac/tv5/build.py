"""生成电视版 / Generate TV5 from the tested TV4 runtime."""
from pathlib import Path
out=Path(__file__).resolve().parent
for name in ["Manifest","Composite.Subtitles"]:
    fn=name+".response.bundle.js"
    s=(out.parent/"tv"/fn).read_text().replace("AC.TV4.","AC.TV5.").replace("[AC4 ","[AC5 ").replace("OTPXB0","OTPXB0NZGUF")
    s=s.replace('  const headers=',(out/'master.js').read_text()+'  const headers=' if name=='Manifest' else '  const headers=')
    s=s[:s.index('    // 保留原有')]+'  }\n'+s[s.index('  try {\n    (function($response'):]
    s=s.replace('(function($response,$done,console){','(function($response,$done,console,$persistentStore){').replace('})(input,done,quiet);','''})(input,done,quiet,{
      read:key=>$persistentStore.read(key==="DualSubs"?"AC.TV5.Cache":key),
      write:(value,key)=>$persistentStore.write(value,key==="DualSubs"?"AC.TV5.Cache":key)
    });''')
    s=s.replace('t["user-agent"]??t["User-Agent"]','t["user-agent"]??t["User-Agent"]??"AppleTV"')
    (out/fn).write_text(s)
