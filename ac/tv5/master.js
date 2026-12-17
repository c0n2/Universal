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
      const db=JSON.parse($persistentStore.read("AC.TV5.Cache")||"{}");
      db.Composite=db.Composite||{}; const cache=db.Composite.Caches=db.Composite.Caches||{}; const pl=cache.Playlists=cache.Playlists||{};
      const entries=new Map(JSON.parse(pl.Master||"[]"));
      entries.delete(url);entries.set(url,pairs);
      pl.Master=JSON.stringify([...entries].slice(-4));
      if($persistentStore.write(JSON.stringify(db),"AC.TV5.Cache")===false)throw Error();
    } catch {mark("M","F");return finish({});}
  }
  mark("M",result);
  return finish({body:lines.join("")});
}
