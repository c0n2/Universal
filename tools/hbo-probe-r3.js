// AC HBO R3. Local stage counters only. No raw URLs, headers, cues or exception text.
(function(finish, report) {
  const raw = $response.body, url = $request.url || "";
  const mode = /[?&]subtype=Official(?:&|$)/.test(url) ? "O" : /[?&]subtype=Translate(?:&|$)/.test(url) ? "T" : "-";
  const cdn=/^https?:\/\/[^/]+\.e\.hbo(?::443)?\//i.test(url)?"EDGE":/^https?:\/\/[^/]+\.h264\.io(?::443)?\//i.test(url)?"H264":/^https?:\/\/[^/]+\.max\.com(?::443)?\//i.test(url)?"MAX":"HBO";
  function trace(stage, state) {
    try {
      const at=Date.now(), prefix="AC.HBO.R3.trace.";
      if(stage==="M" && state==="start") $persistentStore.write("{}",prefix+"S");
      if(stage==="M" || stage==="S") $persistentStore.write(JSON.stringify({at,state,cdn}),prefix+stage);
      const recent=["M","S"].map(k=>{
        const x=JSON.parse($persistentStore.read(prefix+k)||"{}");
        const age=Math.round((at-x.at)/1000);
        return k+"="+(age>=0&&age<=180 ? x.cdn+"/"+x.state+"/"+age+"s":"none");
      });
      report("AC-HBO-R3 recent180s "+recent.join(" ")+" now="+cdn);
    } catch { report("AC-HBO-R3 trace unavailable"); }
  }
  function emit(code) {
    trace(code[0],code);
    const key="AC.HBO.R3."+code.split(" ")[0];
    report("AC-HBO-R3 "+code);
    try {
      const old=JSON.parse($persistentStore.read(key)||"{}");
      if(old.code===code && Date.now()-old.ts<60000) return;
      $persistentStore.write(JSON.stringify({code,ts:Date.now()}),key);
    } catch {}
    try { $notification.post("AC HBO R3",code,""); } catch {}
  }
  const original = typeof raw==="string"?raw:"";
  const master = /^#EXT-X-STREAM-INF:/m.test(original);
  const vtt = /^\s*WEBVTT/.test(original);
  const hls = /^\s*#EXTM3U/.test(original);
  if(!hls && !vtt){emit("X unreadable");return finish({});}
  if(vtt && mode!=="O"){emit("V plain");return finish({});}
  if(hls && !master && mode==="-"){
    if(/\.vtt(?:\?|\s|$)/im.test(original)) emit("S plain");
    return finish({});
  }
  const langs=(original.match(/^#EXT-X-MEDIA:.*TYPE=SUBTITLES.*$/gm)||[]).map(line=>(line.match(/(?:[:,])LANGUAGE="([^"]+)"/i)||[])[1]||"");
  const count=re=>langs.filter(x=>re.test(x)).length;
  const stage=vtt?"V":master?"M":"S";
  const detail=master?" en="+count(/^(en|eng)\b/i)+" zh="+count(/^(zh|cmn|zho)\b/i):" "+mode;
  trace(stage,"start");
  report("AC-HBO-R3 "+stage+" start"+detail);
  const headers=$response.headers||{};
  const input={...$response,headers:{...headers,"Content-Type":vtt?"text/vtt":"application/vnd.apple.mpegurl"},body:original.replace(/^\s+/, "")};
  const quiet={log(){},info(){},warn(){},debug(){},error(){}};
  function done(result) {
    const out=result?.body;
    if(typeof out!=="string"){emit(stage+detail+" empty");return finish({});}
    const changed=vtt?(/[㐀-鿿]/.test(out)&&out!==original?"Chinese":"check"): /[?&]subtype=Official/.test(out)?"Official":/[?&]subtype=Translate/.test(out)?"Translate":"unchanged";
    emit(stage+detail+" "+changed);
    finish(out===input.body && out===original?{}:{body:out});
  }
  try {
    (function($response,$done,console){
/*BUNDLE*/
    })(input,done,quiet);
  } catch {emit(stage+detail+" error");finish({});}
})($done, msg=>console.log(msg));
