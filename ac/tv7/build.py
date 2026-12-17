"""从 TV6 生成电视诊断版 / Generate the TV diagnostic from TV6."""
from pathlib import Path
out=Path(__file__).resolve().parent
for name in ['Manifest','Composite.Subtitles']:
    fn=name+'.response.bundle.js'
    s=(out.parent/'tv6'/fn).read_text().replace("AC.TV6.","AC.TV7.").replace("[AC6 ","[AC7 ")
    s=s.replace('/^[OTPXB0NZGUFLKHRDE]$/','/^(?:[A-Z0]|H[45][0-9]{2}|NET|TLS|DNS|WAIT)$/')
    if name=='Manifest':
        s=s.replace('if(mode==="-"){if(/\\.vtt(?:\\?|\\s|$)/im.test(original))mark("S","P");return finish({});}',r'''if(mode==="-"){
      // 仅缓存当前节目已经配对的原生中文清单。
      // Cache only the native Chinese playlist paired with the active title.
      if(/\.(?:web)?vtt(?:\?|\s|$)/im.test(original)){
        try{
          const p=JSON.parse($persistentStore.read(key+"Cache")).Composite.Caches.Playlists;
          const last=JSON.parse(p.Master).pop()[1];
          if(last.ZH.some(item=>item.URL===url)){
            if($persistentStore.write(JSON.stringify({ts:Date.now(),url,body:original}),key+"Native")!==false){
              mark("S","C");return finish({});
            }
          }
        }catch{}
        mark("S","P");
      }
      return finish({});
    }''')
        i=s.index('  try{\n    return $httpClient.get')
        j=s.index('      if(typeof text',i)
        s=s[:i]+'''  function consume(text,source){
'''+s[j:]
        i=s.index('      mark("S","O");')
        s=s[:i]+'''      mark("S",source);
      finish({body:tagged});
  }
  try{
    const saved=JSON.parse($persistentStore.read(key+"Native")||"{}");
    if(saved.url===pair[1]&&Date.now()-saved.ts<180000&&typeof saved.body==="string"){
      return consume(saved.body,"C");
    }
  }catch{}
  try{
    return $httpClient.get({url:pair[1],headers,timeout:8},(err,res,text)=>{
      const status=parseInt(String(res?.statusCode??res?.status??"").replace(/^HTTP\\/[^ ]+ +/i,""),10);
      if(status>=400&&status<=599)return stop("H"+status);
      if(err){
        const msg=String(err);
        return stop(/timed? ?out|timeout|超时|-1001/i.test(msg)?"WAIT":/dns|resolve|-1003|-1006/i.test(msg)?"DNS":/tls|ssl|certificat|-120[0-6]/i.test(msg)?"TLS":"NET");
      }
      consume(text,"O");
    });
  }catch{return stop("E");}
}
finish({});
})($done);
'''
    (out/fn).write_text(s)
