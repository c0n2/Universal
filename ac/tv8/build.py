"""基于 TV7 生成字幕清单脚本 / Generate the playlist script from TV7."""
from pathlib import Path
out=Path(__file__).resolve().parent
fn="Manifest.response.bundle.js"
s=(out.parent/"tv7"/fn).read_text().replace("AC.TV7.","AC.TV8.").replace("[AC7 ","[AC8 ")
start=s.index("  const allowed=")
end=s.index("  function stop(",start)
helpers=s[start:end]
s=s[:start]+s[end:]
s=s.replace('  if(master){mark',helpers+'  if(master){mark')
s=s.replace('if($persistentStore.write(JSON.stringify({ts:Date.now(),url,body:original})',r'''const zh=original.split(/\r?\n/).map(x=>x.trim()).filter(segment).map(u=>resolve(url,u)).filter(Boolean);
            if($persistentStore.write(JSON.stringify({ts:Date.now(),url,zh,body:original})''')
s=s.replace('      mark("S",source);','''      if($persistentStore.write(JSON.stringify({ts:Date.now(),en:english,zh:chinese,playlist:pair[1]}),key+"Pairs")===false)return stop("F");
      mark("S",source);''')
s=s.replace('if(master){mark("M","B");', """if(master){
    // 在下一次打开清单时清除过期的台词片段。
    // Clear expired cues when another master playlist opens.
    for(let i=0;i<16;i++){
      try{
        const slot=key+"Cue."+i, item=JSON.parse($persistentStore.read(slot)||"{}");
        if(item.at&&Date.now()-item.at>=180000)$persistentStore.write("{}",slot);
      }catch{}
    }
    mark("M","B");""")
(out/fn).write_text(s)
