"""从 RC1 生成电视诊断脚本 / Build TV diagnostics from RC1."""
from pathlib import Path
out=Path(__file__).resolve().parent
for name in ['Manifest','Composite.Subtitles']:
    file=name+'.response.bundle.js'
    s=(out.parent/file).read_text()
    s=s[:s.index('  if ((!hls')] + r'''
  const key="AC.TV4.";
  function mark(k,code){
    try { $persistentStore.write(Date.now()+" "+code,key+k); } catch {}
  }
  function recent(k){
    try {
      const [ts,code]=($persistentStore.read(key+k)||"").split(" ");
      return Date.now()-Number(ts)<180000 && /^[OTPXB0]$/.test(code)?code:"-";
    } catch {return "?";}
  }
  function show(body,status){
    const flag="[AC4 "+recent("M")+recent("S")+status+"] ";
    const marked=body.replace(/(^[^\r\n]*\d{2}:\d{2}\.\d{3}[ \t]+-->[^\r\n]*\r?\n)(?=[^\r\n])/gm,
      (line)=>line+flag);
    finish({body:marked});
  }
  if(vtt && mode!=="O")return show(original,"P");
  if(!hls && !vtt)return finish({});
  if(master){mark("M","B");mark("S","0");}
  if(hls&&!master){
    if(mode==="-"){if(/\.vtt(?:\?|\s|$)/im.test(original))mark("S","P");return finish({});}
    mark("S","B");
  }
''' + s[s.index('  const headers='):]
    s=s[:s.index('    const out=result')] + r'''
    const body=typeof result?.body==="string"?result.body:original;
    if(vtt)return show(body,body!==original&&/[㐀-鿿]/.test(body)?"C":"O");
    const status=text=>text.includes("subtype=Official")?"O":text.includes("subtype=Translate")?"T":"X";
    if(!master){mark("S",status(body));return finish({body});}
    // 保留原有选轨属性，仅替换对应字幕的 URI。
    // Preserve rendition metadata and only change matching subtitle URIs.
    const byURI=new Map();
    for(const line of body.split(/\r?\n/)){
      if(!line.startsWith("#EXT-X-MEDIA:")||!line.includes("TYPE=SUBTITLES"))continue;
      const uri=line.match(/(?:[:,])URI="([^"]+)"/)?.[1];
      if(!uri || !/[?&]subtype=(Official|Translate)/.test(uri))continue;
      const bare=uri.split(/[?&]subtype=/)[0];
      if(!byURI.has(bare)||status(uri)==="O")byURI.set(bare,uri);
    }
    const patched=original.replace(/^#EXT-X-MEDIA:[^\r\n]+/gm,line=>{
      if(!line.includes("TYPE=SUBTITLES")||line.includes("FORCED=YES"))return line;
      return line.replace(/([:,]URI=")([^"]+)"/,(_,prefix,u)=>prefix+(byURI.get(u)||u)+'"');
    });
    mark("M",status(patched));
    finish({body:patched});
  }
''' + s[s.index('  try {\n    (function($response'):]
    s=s.replace('catch {finish({});}', 'catch {if(vtt)show(original,"E");else finish({});}')
    (out/file).write_text(s)
