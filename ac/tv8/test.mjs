import fs from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";
import test from "node:test";
async function run(device, host, client, enOnly, masterHost, folder="",scenario="") {
	const logs = [],
		notifications = [];
	const base = "https://" + host + "/",
		store = {},
		requests = [];
	const inputMaster =
		"#EXTM3U\n" +
		(enOnly ? ["en"] : ["en", "zh-Hans", "zh-Hant"])
			.map(
				(l, i) =>
					'#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="sub",NAME="' +
					(i ? l : "English CC") +
					'",LANGUAGE="' +
					l +
					'",URI="' +
					base +
					l +
					'.m3u8"' +
					(i ? "" : ',CHARACTERISTICS="public.accessibility.transcribes-spoken-dialog"'),
			)
			.join("\n") +
		'\n#EXT-X-STREAM-INF:BANDWIDTH=12345,SUBTITLES="sub"\nvideo.m3u8\n';
	const master = device==="AppleTV" ? inputMaster.replace('LANGUAGE="en"','LANGUAGE="en-001"').replace('LANGUAGE="zh-Hans"','LANGUAGE="zh-Hans-CN"') : inputMaster;
	const media = (l) => "#EXTM3U\n#EXT-X-TARGETDURATION:20\n#EXTINF:20,\n" + base + folder + l + ".vtt\n#EXT-X-ENDLIST\n";
	const sub = (t) => "WEBVTT\n\n00:00:01.000 --> 00:00:03.000\n" + t + "\n\n";
	function exec(url, body, vtt = false) {
		return new Promise((resolve, reject) => {
			const lines = fs
				.readFileSync("ac/tv8/AC-HBO-TV8." + (client === "Loon" ? "plugin" : "srmodule"), "utf8")
				.split("\n")
				.filter((s) => s.includes("AC-HBO-"));
			const matches = lines.filter((s) => new RegExp(s.match(/(?:http-response |pattern=)([^ ,]+)/)[1]).test(url));
			assert.equal(matches.length, 1);
			assert.ok(matches[0].includes(vtt ? "Composite.Subtitles" : "Manifest"));
			const timer = setTimeout(() => reject(Error("timeout")), 2500);
			const ctx = {
				$notification: { post: (...args) => notifications.push(args) },
				$script: { startTime: Date.now() },
				$loon: "1",
				$argument: "[Official,Translate,AUTO,ZH,Forward,Google,false,WARN]",
				$request: { url, method: "GET", headers: { "User-Agent": "AppleCoreMedia/1.0 (" + device + "; CPU OS 18_0)" } },
				$response: { body, headers: { "Content-Type": "application/octet-stream" } },
				$persistentStore: {
					read: (k) => store[k] ?? null,
					write: (v, k) => {
						store[k] = v;
						return true;
					},
				},
				$httpClient: {
					get: (req, cb) => {
						const path = req.url ?? req;
						requests.push(path);
            if(path.endsWith(".m3u8")&&scenario){
              if(scenario==="H403")return cb("denied",{status:"HTTP/2 403 Forbidden"},"");
              return cb("timeout",null,"");
            }
						cb(null, { status: 200, headers: {} }, path.endsWith(".vtt") ? sub("你好") : media(path.split("/").pop().split(".")[0]));
					},
				},
				console: {
					...console,
					log: (...args) => {
						logs.push(args.join(" "));
						if (process.env.DEBUG) console.log(...args);
					},
				},
				$done: (r) => {
					clearTimeout(timer);
					resolve(r?.body ?? body);
				},
				setTimeout,
				clearTimeout,
				TextEncoder,
				TextDecoder,
				URL,
			};
			if (client === "Shadowrocket") {
				delete ctx.$loon;
				delete ctx.$argument;
				ctx.$rocket = true;
			}
			vm.runInNewContext(fs.readFileSync("ac/tv8/" + (vtt ? "Composite.Subtitles" : "Manifest") + ".response.bundle.js", "utf8"), ctx, { timeout: 2000 });
		});
	}
	const cold = await exec(base + "plain.vtt", sub("Hello"), true);
	assert.ok(cold.includes("[AC8 --P] Hello"));
	const a = await exec("https://" + masterHost + "/master.m3u8?demo=1", master);
	assert.equal(store.DualSubs,undefined);
	assert.equal(a.replace(/\?subtype=(?:Official|Translate)(?:&lang=EN)?/g,""),master);
	if (enOnly) {
		assert.ok(a.includes("subtype=Translate"));
		const t=await exec(base+"en.m3u8?subtype=Translate&lang=EN",media("en"));
        assert.ok(t.includes("en.vtt?subtype=Translate&lang=EN"));
        assert.equal(requests.length,0);
        assert.equal(notifications.length, 0);
        return;
	}
	assert.match(a, /en\.m3u8\?subtype=Official/);
	if(scenario==="native"){
    const zh=media("zh-Hans");
    assert.equal(await exec(base+"zh-Hans.m3u8",zh),zh);
    assert.ok((await exec(base+"zh-Hans.vtt",sub("你好"),true)).includes("[AC8 OCS]"));
  }
  const b = await exec(base + "en.m3u8?subtype=Official", media("en"));
	if(scenario&&scenario!=="native"){
    assert.equal(b,media("en"));
    assert.ok((await exec(base+"en.vtt",sub("Hi"),true)).includes("[AC8 O"+scenario+"P]"));
    return;
  }
  if(scenario==="native")assert.equal(requests.length,0);
  assert.match(b, /en\.vtt\?subtype=Official/);
	const c = await exec(base + folder + "en.vtt?subtype=Official", sub("Hello"), true);
	const plain = await exec(base + "plain.vtt?token=SECRET", sub("Hello"), true);
	assert.ok(plain.includes(scenario==="native"?"[AC8 OCP] Hello":"[AC8 OOP] Hello"));
	assert.equal(notifications.length, 0);
	assert.ok(!Object.keys(store).some((k) => k.startsWith("AC.HBO.R3")));
	assert.ok(!logs.join("").includes("SECRET"));
	assert.ok(!requests.includes(base+"en.m3u8"));
	if(scenario==="native")assert.equal(requests.length,0);else assert.ok(requests.includes(base + folder + "zh-Hans.vtt"), JSON.stringify(requests));
	assert.ok(c.includes(scenario==="native"?"[AC8 OCC] Hello":"[AC8 OOC] Hello"));
	assert.match(c, /Hello\s+你好/);
}
for (const device of ["iPhone", "AppleTV"])
	for (const client of ["Loon", "Shadowrocket"])
		for (const enOnly of [false, true])
			for (const [masterHost, host] of [
				["cf.prod.media.max.com", "cf.prod.media.max.com"],
				["edge.e.hbo", "edge.e.hbo"],
				["edge.e.hbo", "cf.prd.media.h264.io"],
			])
				test([device, client, masterHost, host, enOnly ? "translate" : "official"].join(" "), () => run(device, host, client, enOnly, masterHost));

for (const client of ["Loon","Shadowrocket"])
    for (const enOnly of [false,true])
        test(client+" default/ "+(enOnly?"translate":"official"),()=>run("AppleTV","cf.prod.media.max.com",client,enOnly,"edge.e.hbo","default/"));

for(const scenario of ["native","H403","WAIT"])
  for(const client of ["Loon","Shadowrocket"])
    test(client+" "+scenario,()=>run("AppleTV","cf.prod.media.max.com",client,false,"edge.e.hbo","",scenario));

for(const [name,offset,other,expected] of [
  ["overlap", "01.450",false,"C"],
  ["no overlap","06.000",false,"N"],
  ["different playlist","01.000",true,"H"],
]){
 test(name,()=>{
  const now=Date.now(), en="https://edge.e.hbo/en.vtt", zh="https://edge.e.hbo/zh.vtt";
  const store={"AC.TV8.M":now+" O","AC.TV8.S":now+" C",
    "AC.TV8.Pairs":JSON.stringify({ts:now,en:[en],zh:[zh],playlist:"A"}),
    "AC.TV8.Cue.0":JSON.stringify({at:now,uri:zh,playlist:other?"B":"A",text:"WEBVTT\n\n00:00:"+offset+" --> 00:00:07.000\n你好\n\n"})};
  let result;
  vm.runInNewContext(fs.readFileSync("ac/tv8/Composite.Subtitles.response.bundle.js","utf8"),{
    $request:{url:en+"?subtype=Official",headers:{}},
    $response:{body:"WEBVTT\r\n\r\n23\r\n00:00:01.000 --> 00:00:03.000 align:start\r\nHello\r\n\r\n"},
    $persistentStore:{read:k=>store[k]},$httpClient:{get:(r,cb)=>cb("fail",{},null)},$done:r=>{result=r.body}
  });
  assert.ok(result.includes("[AC8 OC"+expected+"] Hello"));
  assert.equal(result.includes("你好"),expected==="C");
  assert.ok(result.includes("align:start"));
 });
}
