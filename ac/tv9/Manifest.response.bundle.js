// 仅观察原始清单，不发起请求或改写播放地址。
// Observe native HLS only. No outbound requests or playlist edits.
(function(){
  const key="AC.TV9.",url=$request.url,original=$response.body;
  if(typeof original!=="string"||!/^\s*#EXTM3U/.test(original))return $done({});
  const master=/^#EXT-X-STREAM-INF:/m.test(original);
  if(!master&&!/\.(?:web)?vtt(?:[?#]|\s|$)/im.test(original))return $done({});
  try{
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
    const abs=resolve(url,u); if(!abs)continue;
    const lang=(a.LANGUAGE||"").toLowerCase(), name=a.NAME||"";
    const en=/^(?:en|eng)(?:[-_ ]|$)/.test(lang)||/^(?:english|英文|英语|英語)(?:\b| |$)/i.test(name);
    const zh=/^(?:zh|cmn|zho|chi)(?:[-_ ]|$)/.test(lang)||/^(?:chinese|简体中文|繁體中文|中文)/i.test(name);
    tracks.push({i,en,zh,entry:{TAG:"#EXT-X-MEDIA",OPTION:a,URL:abs}});
  }

    const list=tracks.filter(t=>t.en!==t.zh).map(t=>[t.en?"E":"Z",t.entry.OPTION["GROUP-ID"],t.entry.URL]);
    const active=$persistentStore.read(key+"master");
    if(list.length){
      if(active!==url){
        for(const lang of ["E","Z"]){
          $persistentStore.write("{}",key+lang);
          for(let i=0;i<6;i++)$persistentStore.write("{}",key+lang+i);
        }
      }
      $persistentStore.write(JSON.stringify(list),key+"tracks");
      $persistentStore.write(url,key+"master");
    }
  }else{
    const list=JSON.parse($persistentStore.read(key+"tracks")||"[]");
    const match=list.find(t=>t[2]===url);
    if(match){
      const files=original.split(/\r?\n/).map(x=>x.trim()).filter(segment).map(x=>resolve(url,x));
      const seq=Number(original.match(/^#EXT-X-MEDIA-SEQUENCE:\s*(\d+)/m)?.[1]||0);
      $persistentStore.write(JSON.stringify({files,seq,group:match[1],track:url,master:$persistentStore.read(key+"master")}),key+match[0]);
    }
  }
  }catch{}
  $done({});
})();
