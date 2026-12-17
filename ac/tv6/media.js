// 直接使用播放器收到的英文清单，只读取同组中文清单。
// Use the active English playlist and fetch only its paired Chinese playlist.
if(hls&&!master&&mode!=="-"){
  const clean=url.replace(/([?&])subtype=(?:Official|Translate)(&|$)/,(_,p,q)=>q?p:"");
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
  const cacheKey="AC.TV6.Cache";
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
  try{
    return $httpClient.get({url:pair[1],headers,timeout:8},(err,res,text)=>{
      if(err||Number(res?.status??res?.statusCode??200)>=400)return stop("H");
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
      mark("S","O");
      finish({body:tagged});
    });
  }catch{return stop("E");}
}
