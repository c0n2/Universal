// 电视诊断版只在原始字幕文本上追加译文，不改动时间轴和样式。
// Append translations in place without serializing timestamps or cue settings.
(function () {
  const raw=$response.body;
  const text=typeof raw==="string"?raw:"";
  const url=$request.url;
  const key="AC.TV9.";
  let stages="--",lang="";
  const timing=/^((?:\d+:)?\d{2}:\d{2}[.,]\d{3})[ \t]+-->[ \t]+((?:\d+:)?\d{2}:\d{2}[.,]\d{3})[^\r\n]*\n/m;
  function ms(s){
    return Math.round(s.replace(",",".").split(":").reduce((v,x)=>60*v+Number(x),0)*1000);
  }
  function blocks(s){return s.replace(/\r\n?/g,"\n").split(/(\n[ \t]*\n+)/);}
  let ended=false;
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
      body[i]=chunk.slice(0,pos)+"[AC9 "+stages+status+"] "+(best?(lang==="E"?en+"\n"+best.value:best.value+"\n"+en):en)+chunk.slice(pos+en.length);
    }
    ended=true;

    $done({body:body.join("")});
  }

  try{
    if(!timing.test(text.replace(/\r\n?/g,"\n")))return $done({});
    const read=k=>JSON.parse($persistentStore.read(key+k)||"{}");
    const en=read("E"),zh=read("Z"),master=$persistentStore.read(key+"master");
    const e=en.files?.indexOf(url)??-1,z=zh.files?.indexOf(url)??-1;
    if((e<0)===(z<0))return send("P");
    lang=e>=0?"E":"Z";
    const own=e>=0?en:zh,other=e>=0?zh:en;
    if(!master||own.master!==master)return send("P");
    const seq=own.seq+Math.max(e,z);
    stages=lang+"-";
    if(text.length>300000)return send("L");
    const slot=key+lang+(seq%6);
    const record=JSON.stringify({at:Date.now(),track:own.track,seq,text});
    if($persistentStore.write(record,slot)===false||$persistentStore.read(slot)!==record)return send("F");
    if(!other.files||other.master!==master||other.group!==own.group)return send("S");
    stages=lang+"+";
    const target=other.files.length===1?other.seq:seq;
    const cached=read((lang==="E"?"Z":"E")+(target%6));
    if(cached.track!==other.track||cached.seq!==target||Date.now()-cached.at>180000)return send("S");
    const cues=[];
    for(const chunk of blocks(cached.text)){
      const m=timing.exec(chunk);
      if(!m||/^NOTE\b/.test(chunk))continue;
      const value=chunk.slice(m.index+m[0].length).trim().replace(/\n+/g," ");
      if(value)cues.push({start:ms(m[1]),end:ms(m[2]),value});
    }
    send("N",cues);
  }catch{send("E");}
})();
