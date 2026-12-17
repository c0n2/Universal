import test from "node:test";
import fs from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";
const rules=fs.readFileSync('ac/tv9/AC-HBO-TV9.plugin','utf8').split('\n').filter(x=>x.startsWith('http-response')).map(x=>[new RegExp(x.split(' ')[1]),x.match(/tv9\/([^,]+)/)[1]]);
for(const host of ['cf.prod.media.max.com','edge.e.hbo','akm.prd.media.h264.io']){
 for(const first of ['en','zh']){
  test(host+' '+first,()=>{
   const db={},base='https://'+host+'/demo/';
   function run(path,body){
    const url=base+path;
    const selected=rules.filter(([r])=>r.test(url));
    assert.equal(selected.length,1);
    let output;
    vm.runInNewContext(fs.readFileSync('ac/tv9/'+selected[0][1],'utf8'),{$request:{url},$response:{body},$persistentStore:{read:k=>db[k],write:(v,k)=>{db[k]=v;return true;}},$done:v=>output=v});
    if(path.includes('m3u8'))assert.deepEqual(Object.keys(output),[]);
    return output.body??body;
   }
   const master='#EXTM3U\n'+['en','zh'].map(l=>'#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="G",LANGUAGE="'+(l==='en'?'en-001':'zh-Hans')+'",NAME="'+l+'",URI="'+l+'.m3u8"').join('\n')+'\n#EXT-X-STREAM-INF:BANDWIDTH=200\nvideo.m3u8';
   run('master.m3u8',master);
   run('video.m3u8','#EXTM3U\n#EXTINF:10,\nfile.m4s');
   const list=l=>run(l+'.m3u8','#EXTM3U\n#EXTINF:10,\ndefault/'+l+'.vtt?x=1\n');
   const play=(l,t='01')=>run('default/'+l+'.vtt?x=1','WEBVTT\n\n00:00:'+t+'.000 --> 00:00:05.000\n'+(l==='en'?'Hello':'你好')+'\n\n');
   list(first);
   assert.ok(play(first).includes('-S]'));
   const second=first==='en'?'zh':'en';
   list(second);
   assert.match(play(second),/\+C\] Hello\n你好/);
   assert.match(play(first),/\+C\] Hello\n你好/);
   run('other.m3u8',master);
   list(first);
   assert.doesNotMatch(play(first),/\+C\]/);
  })
 }
}
test('No extra requests or media rewrite',()=>{
 for(const [rule,f] of rules){
   assert.doesNotMatch(fs.readFileSync('ac/tv9/'+f,'utf8'),/\$httpClient|fetch\(|subtype=/);
   assert.ok(!rule.test('https://edge.e.hbo/a.m4s'));
 }
});
