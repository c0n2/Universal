// 电视诊断版只在原始字幕文本上追加译文，不改动时间轴和样式。
// Append translations in place without serializing timestamps or cue settings.
(function () {
  const raw=$response.body;
  const text=typeof raw==="string"?raw:"";
  const url=$request.url;
  const key="AC.TV8.";
  const allowed=/^https:\/\/(?:[a-z0-9.-]+\.e\.hbo|[a-z0-9.-]+\.pro?d\.media\.(?:max\.com|h264\.io)|manifests(?:\.v2)?\.api\.hbo\.com|[a-z0-9.-]+\.hbomaxcdn\.com)(?::443)?\//i;
  function recent(k){
    try {
      const [timestamp,code]=($persistentStore.read(key+k)||"").split(" ");
      return Date.now()-Number(timestamp)<180000 && /^(?:[A-Z0]|H[45][0-9]{2}|NET|TLS|DNS|WAIT)$/.test(code)?code:"-";
    }catch{return "?";}
  }
  const stages=recent("M")+recent("S");
  const timing=/^((?:\d+:)?\d{2}:\d{2}[.,]\d{3})[ \t]+-->[ \t]+((?:\d+:)?\d{2}:\d{2}[.,]\d{3})[^\r\n]*\n/m;
  function ms(s){
    return Math.round(s.replace(",",".").split(":").reduce((v,x)=>60*v+Number(x),0)*1000);
  }
  function blocks(s){return s.replace(/\r\n?/g,"\n").split(/(\n[ \t]*\n+)/);}
  let ended=false,timer;
  function send(code,cues=[]){
    if(ended)return;
    const body=blocks(text);
    let index=0;
    for(let i=0;i<body.length;i+=2){
      const chunk=body[i],match=timing.exec(chunk);
      if(!match||/^NOTE\b/.test(chunk))continue;
      const pos=match.index+match[0].length;
      const en=chunk.slice(pos).trimEnd();
      if(!en)continue;
      const start=ms(match[1]),end=ms(match[2]);
      while(index<cues.length&&cues[index].end<=start)index++;
      let best=null,score=0;
      for(let j=index;j<cues.length&&cues[j].start<end;j++){
        const c=cues[j], overlap=Math.min(end,c.end)-Math.max(start,c.start);
        if(overlap>score&&overlap>=0.35*Math.min(end-start,c.end-c.start)){best=c;score=overlap;}
      }
      const status=best?"C":code;
      body[i]=chunk.slice(0,pos)+"[AC8 "+stages+status+"] "+en+(best?"\n"+best.value:"")+chunk.slice(pos+en.length);
    }
    ended=true;
    if(timer&&typeof clearTimeout==="function")clearTimeout(timer);
    $done({body:body.join("")});
  }
  // 只复用同一中文清单的字幕片段，最多保留最近 16 个槽位。
  // Reuse cues only from the matching Chinese playlist, with 16 bounded cache slots.
  function merge(data,miss){
    const cues=[];
    for(const line of blocks(data)){
      const m=timing.exec(line);
      if(!m||/^NOTE\b/.test(line))continue;
      const value=line.slice(m.index+m[0].length).trim().replace(/\n+/g," ");
      if(value)cues.push({start:ms(m[1]),end:ms(m[2]),value});
    }
    return send(miss,cues);
  }
  const path=s=>s.split(/[?#]/)[0];
  function locate(list,target){
    const exact=list.indexOf(target);
    if(exact>=0)return exact;
    const matches=list.filter(u=>path(u)===path(target));
    return matches.length===1?list.indexOf(matches[0]):-1;
  }
  try{
    if(!timing.test(text.replace(/\r\n?/g,"\n")))return $done({});
    if(!/[?&]subtype=Official(?:&|$)/.test(url)){
      const saved=JSON.parse($persistentStore.read(key+"Native")||"{}");
      if(!saved.ts||Date.now()-saved.ts>180000||!saved.zh)return send("P");
      const index=locate(saved.zh,url);
      if(index<0)return send("P");
      const slot=key+"Cue."+(index%16);
      if(text.length>300000)return send("L");
      const value=JSON.stringify({at:Date.now(),playlist:saved.url,uri:saved.zh[index],text});
      if($persistentStore.write(value,slot)===false||$persistentStore.read(slot)!==value)return send("F");
      return send("S");
    }
    const pairs=JSON.parse($persistentStore.read(key+"Pairs")||"{}");
    if(!pairs.ts||Date.now()-pairs.ts>14400000)return send("K");
    const en=pairs.en,zh=pairs.zh;
    const idx=locate(en,url.replace(/[?&]subtype=Official(?=&|$)/,""));
    if(idx<0)return send("I");
    if(zh.length!==en.length&&zh.length!==1)return send("D");
    const zi=zh.length===1?0:idx;
    const target=zh[zi];
    const cached=JSON.parse($persistentStore.read(key+"Cue."+(zi%16))||"{}");
    if(cached.playlist===pairs.playlist&&cached.uri===target&&Date.now()-cached.at<180000)
      return merge(cached.text,"N");
    if(!allowed.test(target)||target===url)return send("K");
    const headers={};
    for(const [k,v] of Object.entries($request.headers||{}))
      if(/^(user-agent|accept|accept-language)$/i.test(k))headers[k]=v;
    if(typeof setTimeout==="function")timer=setTimeout(()=>send("W"),5500);
    $httpClient.get({url:target,headers,timeout:5},(err,res,data)=>{
      if(ended)return;
      try {
        if(err||Number(res?.status??res?.statusCode??200)>=400)return send("H");
        if(typeof data!=="string"||!timing.test(data))return send("R");
        merge(data,"A");
      }catch{send("E");}
    });
  }catch{send("E");}
})();
