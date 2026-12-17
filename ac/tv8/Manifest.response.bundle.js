// AC HBO R3 adds edge CDN support to DualSubs v1.7.5 - Apache-2.0
// AC HBO R3. Local stage counters only. No raw URLs, headers, cues or exception text.
(function(finish) {
  const raw = $response.body, url = $request.url || "";
  const mode = /[?&]subtype=Official(?:&|$)/.test(url) ? "O" : /[?&]subtype=Translate(?:&|$)/.test(url) ? "T" : "-";
  const original = typeof raw==="string"?raw:"";
  const master = /^#EXT-X-STREAM-INF:/m.test(original);
  const vtt = /^\s*WEBVTT/.test(original);
  const hls = /^\s*#EXTM3U/.test(original);

  const key="AC.TV8.";
  function mark(k,code){
    try { $persistentStore.write(Date.now()+" "+code,key+k); } catch {}
  }
  function recent(k){
    try {
      const [ts,code]=($persistentStore.read(key+k)||"").split(" ");
      return Date.now()-Number(ts)<180000 && /^(?:[A-Z0]|H[45][0-9]{2}|NET|TLS|DNS|WAIT)$/.test(code)?code:"-";
    } catch {return "?";}
  }
  function show(body,status){
    const flag="[AC8 "+recent("M")+recent("S")+status+"] ";
    const marked=body.replace(/(^[^\r\n]*\d{2}:\d{2}\.\d{3}[ \t]+-->[^\r\n]*\r?\n)(?=[^\r\n])/gm,
      (line)=>line+flag);
    finish({body:marked});
  }
  if(vtt && mode!=="O")return show(original,"P");
  if(!hls && !vtt)return finish({});
  const allowed=/^https:\/\/(?:[a-z0-9.-]+\.e\.hbo|[a-z0-9.-]+\.pro?d\.media\.(?:max\.com|h264\.io)|manifests(?:\.v2)?\.api\.hbo\.com|[a-z0-9.-]+\.hbomaxcdn\.com)(?::443)?\//i;
  function resolve(base,uri){
    const root=base.match(/^https:\/\/[^/]+/i)?.[0];
    if(!root||!uri||/[\\\s]/.test(uri))return "";
    const full=/^https?:\/\//i.test(uri)?uri:uri.startsWith("//")?"https:"+uri:uri.startsWith("/")?root+uri:base.split("?")[0].replace(/[^/]*$/,"")+uri;
    if(!allowed.test(full))return "";
    const part=full.match(/^(https:\/\/[^/]+)\/([^?#]*)(.*)$/i);
    const path=[];
    for(const token of part[2].split("/")){
      if(token==="..")path.pop();
      else if(token!==".")path.push(token);
    }
    return part[1]+"/"+path.join("/")+part[3];
  }
  function segment(line){
    return !line.startsWith("#")&&/\.(?:web)?vtt(?:[?#]|$)/i.test(line)&&!/(?:^|\/)(?:blank|empty)\.(?:web)?vtt$/i.test(line.split("?")[0]);
  }
  if(master){
    // 在下一次打开清单时清除过期的台词片段。
    // Clear expired cues when another master playlist opens.
    for(let i=0;i<16;i++){
      try{
        const slot=key+"Cue."+i, item=JSON.parse($persistentStore.read(slot)||"{}");
        if(item.at&&Date.now()-item.at>=180000)$persistentStore.write("{}",slot);
      }catch{}
    }
    mark("M","B");mark("S","0");}
  if(hls&&!master){
    if(mode==="-"){
      // 仅缓存当前节目已经配对的原生中文清单。
      // Cache only the native Chinese playlist paired with the active title.
      if(/\.(?:web)?vtt(?:\?|\s|$)/im.test(original)){
        try{
          const p=JSON.parse($persistentStore.read(key+"Cache")).Composite.Caches.Playlists;
          const last=JSON.parse(p.Master).pop()[1];
          if(last.ZH.some(item=>item.URL===url)){
            const zh=original.split(/\r?\n/).map(x=>x.trim()).filter(segment).map(u=>resolve(url,u)).filter(Boolean);
            if($persistentStore.write(JSON.stringify({ts:Date.now(),url,zh,body:original}),key+"Native")!==false){
              mark("S","C");return finish({});
            }
          }
        }catch{}
        mark("S","P");
      }
      return finish({});
    }
    mark("S","B");
  }
// 只重写英语字幕地址，保留原始轨道属性。
// Rewrite English subtitle URIs only and preserve rendition metadata.
if (master) {
  const lines=original.split(/(?=\n)/);
  const tracks=[];
  for(const [i,line] of lines.entries()){
    if(!/^#EXT-X-MEDIA:/i.test(line.trimStart()))continue;
    const a={};
    const attrs=/([A-Z0-9-]+)\s*=\s*(?:"([^"]*)"|([^,\r\n]*))/ig;
    let m;
    while((m=attrs.exec(line)))a[m[1].toUpperCase()]=(m[2]??m[3]).trim();
    if(a.TYPE!=="SUBTITLES"||a.FORCED==="YES"||!a.URI||!a["GROUP-ID"])continue;
    const u=a.URI;
    const origin=url.match(/^https?:\/\/[^/]+/i)?.[0];
    const abs=/^https?:\/\//i.test(u)?u:u.startsWith("//")?"https:"+u:u.startsWith("/")?origin+u:url.split("?")[0].replace(/[^/]*$/,"")+u;
    if(!/^https?:\/\/(?:[^/?#]+\.e\.hbo|[^/?#]+\.pro?d\.media\.(?:max\.com|h264\.io)|manifests(?:\.v2)?\.api\.hbo\.com|[^/?#]+\.hbomaxcdn\.com)(?::443)?\//i.test(abs)||/[?&]subtype=/.test(u))continue;
    const lang=(a.LANGUAGE||"").toLowerCase(), name=a.NAME||"";
    const en=/^(?:en|eng)(?:[-_ ]|$)/.test(lang)||/^(?:english|英文|英语|英語)(?:\b| |$)/i.test(name);
    const zh=/^(?:zh|cmn|zho|chi)(?:[-_ ]|$)/.test(lang)||/^(?:chinese|简体中文|繁體中文|中文)/i.test(name);
    tracks.push({i,en,zh,entry:{TAG:"#EXT-X-MEDIA",OPTION:a,URL:abs}});
  }
  const pairs={AUTO:[],ZH:[]};
  let result=tracks.length?"N":"Z";
  for(const t of tracks.filter(x=>x.en)){
    const a=t.entry.OPTION;
    const candidates=tracks.filter(x=>x.zh&&!x.en&&x.entry.OPTION["GROUP-ID"]===a["GROUP-ID"]);
    const second=candidates.find(x=>/hans|zh[-_]cn|simplified|简体/i.test(x.entry.OPTION.LANGUAGE+" "+x.entry.OPTION.NAME))||candidates[0];
    if(!second&&tracks.some(x=>x.zh)){if(result!=="O")result="G";continue;}
    const next=a.URI+(a.URI.includes("?")?"&":"?")+(second?"subtype=Official":"subtype=Translate&lang=EN");
    const replaced=lines[t.i].replace(/([:,]\s*URI\s*=\s*)"[^"]*"/i,(_,lead)=>lead+'"'+next+'"');
    if(replaced===lines[t.i]){if(result!=="O")result="U";continue;}
    lines[t.i]=replaced;
    if(second){pairs.AUTO.push(t.entry);pairs.ZH.push(second.entry);result="O";}
    else result="T";
  }
  if(pairs.AUTO.length){
    try {
      const db=JSON.parse($persistentStore.read("AC.TV8.Cache")||"{}");
      db.Composite=db.Composite||{}; const cache=db.Composite.Caches=db.Composite.Caches||{}; const pl=cache.Playlists=cache.Playlists||{};
      const entries=new Map(JSON.parse(pl.Master||"[]"));
      entries.delete(url);entries.set(url,pairs);
      pl.Master=JSON.stringify([...entries].slice(-4));
      if($persistentStore.write(JSON.stringify(db),"AC.TV8.Cache")===false)throw Error();
    } catch {mark("M","F");return finish({});}
  }
  mark("M",result);
  return finish({body:lines.join("")});
}
// 直接使用播放器收到的英文清单，只读取同组中文清单。
// Use the active English playlist and fetch only its paired Chinese playlist.
if(hls&&!master&&mode!=="-"){
  const clean=url.replace(/([?&])subtype=(?:Official|Translate)(&|$)/,(_,p,q)=>q?p:"");
  function stop(code){mark("S",code);finish({});}
  const english=[];
  const tagged=original.replace(/^[^\r\n]+/gm,line=>{
    const uri=line.trim();
    if(!segment(uri))return line;
    const target=resolve(clean,uri);
    if(!target)return line;
    english.push(target);
    const tag=mode==="O"?"Official":"Translate&lang=EN";
    const path=uri.split("#")[0];
    const value=/[?&]subtype=/.test(path)?path:path+(path.includes("?")?"&":"?")+"subtype="+tag;
    return line.replace(uri,()=>value+uri.slice(path.length));
  });
  if(!english.length)return stop("L");
  if(mode==="T"){mark("S","T");return finish({body:tagged});}
  const cacheKey="AC.TV8.Cache";
  let pair;
  try{
    const p=JSON.parse($persistentStore.read(cacheKey)||"{}").Composite.Caches.Playlists;
    for(const [,value] of JSON.parse(p.Master).reverse()){
      const index=value.AUTO.findIndex(item=>resolve(clean,item.URL)===clean);
      if(index>=0){pair=[value.AUTO[index].URL,value.ZH[index].URL];break;}
    }
  }catch{return stop("F");}
  if(!pair||!allowed.test(pair[1]))return stop("K");
  const headers={};
  for(const [k,v] of Object.entries($request.headers||{})){
    if(/^(user-agent|accept|accept-language)$/i.test(k))headers[k]=v;
  }
  function consume(text,source){
      if(typeof text!=="string"||!/^\s*#EXTM3U/.test(text))return stop("R");
      const chinese=text.split(/\r?\n/).map(x=>x.trim()).filter(segment).map(u=>resolve(pair[1],u)).filter(Boolean);
      if(!chinese.length)return stop("D");
      try{
        const db=JSON.parse($persistentStore.read(cacheKey));
        const p=db.Composite.Caches.Playlists;
        const entries=new Map(JSON.parse(p.Subtitle||"[]"));
        for(const [k,v] of [[pair[0],english],[pair[1],chinese]]){
          entries.delete(k);entries.set(k,v);
        }
        p.Subtitle=JSON.stringify([...entries].slice(-8));
        if($persistentStore.write(JSON.stringify(db),cacheKey)===false)return stop("F");
      }catch{return stop("F");}
      if($persistentStore.write(JSON.stringify({ts:Date.now(),en:english,zh:chinese,playlist:pair[1]}),key+"Pairs")===false)return stop("F");
      mark("S",source);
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
      const status=parseInt(String(res?.statusCode??res?.status??"").replace(/^HTTP\/[^ ]+ +/i,""),10);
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
