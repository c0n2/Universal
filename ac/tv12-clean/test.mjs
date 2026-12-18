import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";

const base = "https://edge.e.hbo/demo/";
const master =
	'#EXTM3U\n#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="g",LANGUAGE="en-001",NAME="English CC",URI="en.m3u8?token=e"\n' +
	'#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="g",LANGUAGE="zh-Hans",NAME="Chinese (Simplified)",URI="zh.m3u8?token=z"\n' +
	'#EXT-X-STREAM-INF:BANDWIDTH=12345,SUBTITLES="g"\nvideo.m3u8\n';
const list = (lang) =>
	"#EXTM3U\n#EXT-X-TARGETDURATION:10\n" + Array.from({ length: 360 }, (_, i) => "#EXTINF:10,\n" + lang + i + ".vtt\n").join("") + "#EXT-X-ENDLIST\n";
const vtt = (line, i) =>
	"WEBVTT\r\nX-TIMESTAMP-MAP=LOCAL:00:00:00.000,MPEGTS:" +
	i * 900000 +
	"\r\n\r\nNOTE test\r\n\r\n23\r\n00:00:01.000 --> 00:00:03.000 align:start\r\n" +
	line +
	"\r\n\r\n";

function player(clean) {
	const dir = clean ? "ac/tv12-clean/" : "ac/tv12/";
	const engine = new vm.Script(fs.readFileSync(dir + "HBO.response.js", "utf8"));
	const db = new Map(),
		requests = [];
	const replies = new Map([
		["en.m3u8?token=e", list("en")],
		["zh.m3u8?token=z", list("zh")],
	]);
	let time = 1000000;
	function run(path, body) {
		const out = [];
		engine.runInNewContext(
			{
				Date: { now: () => time },
				$request: { url: base + path, headers: { "User-Agent": "AppleCoreMedia" } },
				$response: { body },
				$persistentStore: {
					read: (k) => db.get(k),
					write: (v, k) => {
						db.set(k, v);
						return true;
					},
				},
				$httpClient: {
					get: (req, cb) => {
						requests.push(JSON.stringify(req));
						const data = replies.get(req.url.slice(base.length));
						if (data) cb(null, { status: 200 }, data);
						else cb("timeout", null, "");
					},
				},
				$done: (o) => out.push(o),
			},
			{ timeout: 1500 },
		);
		assert.equal(out.length, 1);
		if (path.includes(".m3u8")) assert.deepEqual(Object.keys(out[0]), []);
		return out[0].body ?? body;
	}
	return { run, replies, requests, db, advance: (ms) => (time += ms) };
}

for (const lang of ["en", "zh"])
	test("单选 " + lang + " 后首播、前后跳转、缓存和跨集均保持英文在上，去除所有标记", () => {
		const clean = player(true),
			original = player(false);
		const peer = lang === "en" ? "zh" : "en";
		for (const episode of [1, 2]) {
			for (const p of [clean, original]) {
				p.run("episode" + episode + ".m3u8", master);
				p.run(lang + ".m3u8?token=" + lang[0], list(lang));
			}
			for (const i of [0, 180, 181, 24, 24]) {
				const lines = { en: "Hello " + episode + "-" + i, zh: "你好 " + episode + "-" + i };
				for (const p of [clean, original]) {
					p.advance(i === 180 ? 300000 : 10000);
					p.replies.set(peer + i + ".vtt", vtt(lines[peer], i));
				}
				const input = vtt(lines[lang], i),
					file = lang + i + ".vtt";
				const actual = clean.run(file, input),
					marked = original.run(file, input);
				assert.equal(actual, vtt(lines.en + "\r\n" + lines.zh, i));
				assert.equal(actual, marked.replace(/\[AC12 [EZ]\+[AC]\] /g, ""));
				assert.deepEqual(clean.requests, original.requests);
				assert.deepEqual(clean.db, original.db);
			}
		}
	});
test("英文单轨原样返回且没有翻译请求", () => {
	const { run, requests } = player(true);
	run(
		"master.m3u8",
		master
			.split("\n")
			.filter((x) => !x.includes("Chinese"))
			.join("\n"),
	);
	run("en.m3u8?token=e", list("en"));
	const raw = vtt("<i>Original</i>", 0);
	assert.equal(run("en0.vtt", raw), raw);
	assert.equal(requests.length, 0);
});
test("补取超时后原文无报码，冷却结束恢复双语", () => {
	const { run, replies, advance } = player(true);
	run("master.m3u8", master);
	run("en.m3u8?token=e", list("en"));
	for (const i of [0, 1]) assert.equal(run("en" + i + ".vtt", vtt("Hello", i)), vtt("Hello", i));
	advance(16000);
	replies.set("zh2.vtt", vtt("你好", 2));
	assert.equal(run("en2.vtt", vtt("Hello", 2)), vtt("Hello\r\n你好", 2));
});
test("固定脚本版本，保持 TV12 的请求规则、超时及主机范围", () => {
	const clean = fs.readFileSync("ac/tv12-clean/AC-HBO-TV12-Clean.plugin", "utf8");
	const original = fs.readFileSync("ac/tv12/AC-HBO-TV12.plugin", "utf8");
	const refs = [
		...clean.matchAll(/script-path=https:\/\/raw\.githubusercontent\.com\/c0n2\/Universal\/([a-f0-9]{40})\/ac\/tv12-clean\/HBO\.response\.js,/g),
	];
	assert.equal(refs.length, 2);
	assert.equal(refs[0][1], refs[1][1]);
	const rules = (s) =>
		s
			.slice(s.indexOf("[Script]"))
			.replace(/script-path=[^,]+/g, "")
			.replaceAll("-Clean-", "-");
	assert.equal(rules(clean), rules(original));
});
