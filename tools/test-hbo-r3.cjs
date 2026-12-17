const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict')
async function run(device,host,client,enOnly,masterHost){
const logs=[];const base='https://'+host+'/',store={},requests=[]
const master='#EXTM3U\n'+(enOnly?['en']:['en','zh-Hans','zh-Hant']).map((l,i)=>'#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="sub",NAME="'+(i?l:'English CC')+'",LANGUAGE="'+l+'",URI="'+base+l+'.m3u8"'+(i?'':',CHARACTERISTICS="public.accessibility.transcribes-spoken-dialog"')).join('\n')+'\n#EXT-X-STREAM-INF:BANDWIDTH=12345,SUBTITLES="sub"\nvideo.m3u8\n'
const media=l=>'#EXTM3U\n#EXT-X-TARGETDURATION:20\n#EXTINF:20,\n'+base+l+'.vtt\n#EXT-X-ENDLIST\n'
const sub=t=>'WEBVTT\n\n00:00:01.000 --> 00:00:03.000\n'+t+'\n\n'
function exec(url,body,vtt=false){
return new Promise((resolve,reject)=>{
const lines=fs.readFileSync('testing/hbo-r3/AC-HBO-R3.'+(client==='Loon'?'plugin':'srmodule'),'utf8').split('\n').filter(s=>s.includes('script-path='))
const matches=lines.filter(s=>new RegExp(s.match(/(?:http-response |pattern=)([^ ,]+)/)[1]).test(url))
assert.equal(matches.length,1)
assert.ok(matches[0].includes(vtt?'Composite.Subtitles':'Manifest'))
const timer=setTimeout(()=>reject(Error('timeout')),2500)
const ctx={$script:{startTime:Date.now()},$loon:'1',$argument:'[Official,Translate,AUTO,ZH,Forward,Google,false,WARN]',$request:{url,method:'GET',headers:{'User-Agent':'AppleCoreMedia/1.0 ('+device+'; CPU OS 18_0)'}},$response:{body,headers:{'Content-Type':'application/octet-stream'}},$persistentStore:{read:k=>store[k]??null,write:(v,k)=>{store[k]=v;return true}},$httpClient:{get:(req,cb)=>{const path=req.url??req; requests.push(path);cb(null,{status:200,headers:{}},path.endsWith('.vtt')?sub('你好'):media(path.split('/').pop().split('.')[0]))}},console:{...console,log:(...args)=>{logs.push(args.join(' '));if(process.env.DEBUG)console.log(...args)}},$done:r=>{clearTimeout(timer);resolve(r?.body??body)},setTimeout,clearTimeout,TextEncoder,TextDecoder,URL}
if(client==='Shadowrocket'){delete ctx.$loon;delete ctx.$argument;ctx.$rocket=true}
vm.runInNewContext(fs.readFileSync('testing/hbo-r3/'+(vtt?'Composite.Subtitles':'Manifest')+'.response.bundle.js','utf8'),ctx,{timeout:2000})
})}
const a=await exec('https://'+masterHost+'/master.m3u8?demo=1',master)
if(enOnly){assert.ok(a.includes('subtype=Translate'));console.log('PASS Translate playlist',device,client);return}
assert.match(a,/en\.m3u8\?subtype=Official/)
const b=await exec(base+'en.m3u8?subtype=Official',media('en'))
assert.match(b,/en\.vtt\?subtype=Official/)
const c=await exec(base+'en.vtt?subtype=Official',sub('Hello'),true)
const plain=await exec(base+'plain.vtt?token=SECRET',sub('Hello'),true)
assert.equal(plain,sub('Hello'))
assert.ok(logs.some(x=>x.includes('V plain')))
assert.ok(logs.some(x=>x.includes('recent180s M=')&&x.includes('zh=2 Official')&&x.includes('S O Official')))
assert.ok(!logs.join('').includes('SECRET'))
assert.ok(requests.includes(base+'zh-Hans.vtt'),JSON.stringify(requests))
assert.match(c,/Hello\s+你好/)
console.log('PASS',client,device,host)
}
(async()=>{for(const device of ['iPhone','AppleTV'])for(const client of ['Loon','Shadowrocket'])for(const enOnly of [false,true])for(const [masterHost,host] of [['cf.prod.media.max.com','cf.prod.media.max.com'],['edge.e.hbo','edge.e.hbo'],['edge.e.hbo','cf.prd.media.h264.io']]) await run(device,host,client,enOnly,masterHost)})().catch(e=>{console.error(e);process.exitCode=1})
