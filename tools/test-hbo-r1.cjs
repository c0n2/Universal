const assert=require('node:assert/strict'), fs=require('node:fs')
const Console={log(){},debug(){},info(){},warn(){}}
function get(name,env={}){
 const source=fs.readFileSync('src/'+name+'.mjs','utf8').replace(/^import .*$/gm,'').replace('export default ','return ')
 return Function('Console',...Object.keys(env),source)(Console,...Object.values(env))
}
const db=get('function/database'), cfg=db.Universal.Configs.Languages
const Attr=get('class/AttrList',{aPath:(_,v)=>v,setOption:get('function/setOption')})
const queue=get('function/constructSubtitlesQueue'), Composite=get('class/Composite')
function check(platform,device,zh,group='subs',types=['Official','Translate'],forced='NO'){
 const a=new Attr('application/x-mpegURL',platform)
 const files=['en',...zh].map((l,i)=>({TAG:'#EXT-X-MEDIA',OPTION:{NAME:i?l:'English CC',LANGUAGE:l,TYPE:'SUBTITLES',FORCED:i?forced:'NO','GROUP-ID':i?group:'subs',URI:l+'.m3u8',CHARACTERISTICS:i?undefined:'public.accessibility.transcribes-spoken-dialog'}}))
 const opts={AUTO:a.get('',files,'SUBTITLES',cfg.AUTO),ZH:a.get('',files,'SUBTITLES',cfg.ZH)}
 a.set(files,opts,types,['AUTO','ZH'],platform==='Disney+',device)
 return files.map(f=>f.OPTION.URI)
}
for(const p of ['Max','HBOMax'])for(const d of ['iPhone','AppleTV']){
 assert.deepEqual(check(p,d,['zh-Hans','zh-Hant']),['en.m3u8?subtype=Official','zh-Hans.m3u8','zh-Hant.m3u8'])
 assert.match(check(p,d,['zh-Hant'])[0],/Official/)
 assert.match(check(p,d,[])[0],/Translate/)
 assert.match(check(p,d,['zh-Hans'],'another')[0],/Translate/)
 assert.match(check(p,d,['zh-Hans'],'subs',['Official','Translate'],'YES')[0],/Translate/)
 assert.match(check(p,d,['zh-Hans'],'subs',['Translate'])[0],/Translate/)
}
assert.ok(check('Disney+','AppleTV',['zh-Hans']).some(u=>u.includes('Official')))
assert.equal(check('Apple','iPhone',['zh-Hans'],'subs',['Official'])[0],'en.m3u8')
assert.equal(queue({headers:{}},'en.vtt',['en.vtt'],['zh.vtt'])[0].url,'zh.vtt')
const cue=text=>({body:[{timeStamp:1234,text}]})
const c=new Composite()
assert.equal(c.webVTT(cue('Hello'),cue('你好'),0,1000,db.Composite.Settings.Position).body[0].text,'Hello\n你好')
console.log('PASS HBO + controls + single VTT + Forward')
