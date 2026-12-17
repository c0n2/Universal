import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";

const base = "https://edge.e.hbo/demo/";
const master =
	"#EXTM3U\n" +
	[
		["en", "en-001", "English CC"],
		["trad", "zh-Hant", "Chinese (Traditional)"],
		["zh", "zh-Hans-CN", "Chinese (Simplified)"],
	]
		.map(([file, lang, name]) => '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="sub",LANGUAGE="' + lang + '",NAME="' + name + '",URI="' + file + '.m3u8"')
		.join("\n") +
	'\n#EXT-X-STREAM-INF:BANDWIDTH=12345,SUBTITLES="sub"\nvideo.m3u8\n';
const media = (lang, n = 360) =>
	"#EXTM3U\n#EXT-X-TARGETDURATION:10\n#EXT-X-MEDIA-SEQUENCE:" +
	(lang === "en" ? 40 : 77) +
	"\n" +
	Array.from({ length: n }, (_, i) => "#EXTINF:10,\n" + lang + i + ".vtt\n").join("") +
	"#EXT-X-ENDLIST\n";
const vtt = (line, i = 0) =>
	"WEBVTT\r\nX-TIMESTAMP-MAP=LOCAL:00:00:00.000,MPEGTS:" +
	i * 900000 +
	"\r\n\r\n17\r\n00:00:01.000 --> 00:00:03.000 align:start\r\n" +
	line +
	"\r\n\r\n";

function player(version = 11) {
	const dir = "ac/tv" + version + "/";
	const plugin = fs.readFileSync(dir + "AC-HBO-TV" + version + ".plugin", "utf8");
	const rules = plugin
		.split("\n")
		.filter((x) => x.startsWith("http-response"))
		.map((x) => [new RegExp(x.split(" ")[1]), x.split("script-path=")[1].split(",")[0].split("/").pop()]);
	const db = {},
		requests = [],
		responses = new Map();
	let now = Date.now(),
		block = false;
	function run(path, body, delayed = false) {
		const url = path.startsWith("https:") ? path : base + path;
		const selected = rules.filter(([rule]) => rule.test(url));
		assert.equal(selected.length, 1, url);
		const outputs = [];
		vm.runInNewContext(
			fs.readFileSync(dir + selected[0][1], "utf8"),
			{
				Date: { now: () => now },
				$loon: "1",
				$request: { url, headers: { "User-Agent": "AppleCoreMedia", Cookie: "private", Authorization: "secret", Range: "bytes=0-" } },
				$response: { body },
				$persistentStore: {
					read: (k) => db[k] ?? null,
					write: (v, k) => {
						if (block) return false;
						db[k] = v;
						return true;
					},
				},
				$httpClient: {
					get: (req, cb) => {
						requests.push(req);
						const reply = responses.get(req.url);
						if (typeof reply === "function") return reply(cb);
						if (typeof reply === "string") return cb(null, { status: 200 }, reply);
						cb("timeout", null, "");
					},
				},
				$done: (r) => outputs.push(r),
			},
			{ timeout: 1500 },
		);
		if (delayed) return outputs;
		assert.equal(outputs.length, 1);
		if (path.includes(".m3u8")) assert.deepEqual(Object.keys(outputs[0]), []);
		return outputs[0].body ?? body;
	}
	return { run, db, requests, rules, plugin, responses, advance: (ms) => (now += ms), block: () => (block = true) };
}
test("TV10 复现正常播放后跨越三十分钟的缓存缺失", () => {
	const { run, requests, advance } = player(10);
	run("master.m3u8", master);
	run("en.m3u8", media("en"));
	assert.match(run("en0.vtt", vtt("Hello")), /E\+S/);
	run("zh.m3u8", media("zh"));
	assert.match(run("zh0.vtt", vtt("你好")), /Z\+C\] Hello\r\n你好/);
	advance(240000);
	assert.match(run("zh180.vtt", vtt("后面", 180)), /Z\+W\] 后面/);
	assert.equal(requests.length, 0);
});
for (const first of ["en", "zh"])
	test("TV11 单选 " + first + "，开播、连续播放和大幅快进均按需补齐", () => {
		const { run, requests, responses, advance } = player();
		const peer = first === "en" ? "zh" : "en";
		const script = { en: ["Hello", "Continue", "Here"], zh: ["你好", "继续", "这里"] };
		run("master.m3u8", master);
		assert.equal(requests.length, 0);
		responses.set(base + peer + ".m3u8", media(peer));
		run(first + ".m3u8", media(first));
		assert.deepEqual(
			requests.map((x) => x.url),
			[base + peer + ".m3u8"],
		);
		for (const [k, i] of [0, 1, 180].entries()) {
			if (i === 180) advance(240000);
			const path = first + i + ".vtt";
			responses.set(base + peer + i + ".vtt", vtt(script[peer][k], i));
			const input = vtt(script[first][k], i);
			const code = first === "en" ? "E+" : "Z+";
			const expected = script.en[k] + "\r\n" + script.zh[k];
			assert.equal(run(path, input), input.replace(script[first][k], "[AC11 " + code + "A] " + expected));
			assert.equal(run(path, input), input.replace(script[first][k], "[AC11 " + code + "C] " + expected));
			assert.equal(requests.length, k + 2);
		}
		for (const req of requests) {
			assert.ok(req.timeout >= 1000 && req.timeout < 3000);
			assert.equal(req["auto-redirect"], false);
			assert.equal(req["auto-cookie"], false);
			assert.deepEqual(Object.keys(req.headers), ["User-Agent"]);
		}
	});
test("中文清单请求超时，切换到简中后原有本地合并仍可用", () => {
	const { run, requests } = player();
	run("master.m3u8", master);
	run("en.m3u8", media("en", 2));
	assert.match(run("en0.vtt", vtt("Hello")), /E\+LWAIT\] Hello/);
	run("zh.m3u8", media("zh", 2));
	assert.match(run("zh0.vtt", vtt("你好")), /Z\+C\] Hello\r\n你好/);
	assert.equal(requests.length, 1);
});
test("英文分片超时后短暂停止补取，之后恢复", () => {
	const { run, requests, responses, advance } = player();
	run("master.m3u8", master);
	responses.set(base + "en.m3u8", media("en", 5));
	run("zh.m3u8", media("zh", 5));
	assert.match(run("zh0.vtt", vtt("你好")), /Z\+WAIT\] 你好/);
	assert.match(run("zh1.vtt", vtt("再见", 1)), /Z\+D\] 再见/);
	assert.equal(requests.length, 2);
	advance(16000);
	responses.set(base + "en2.vtt", vtt("Hello", 2));
	assert.match(run("zh2.vtt", vtt("你好", 2)), /Z\+A\] Hello\r\n你好/);
	assert.equal(requests.length, 3);
});
test("另一轨不同步时保留原文，跨不连续点不补取", () => {
	const { run, requests, responses } = player();
	run("master.m3u8", master);
	responses.set(base + "en.m3u8", media("en", 2).replace("#EXTINF:10,\nen1", "#EXT-X-DISCONTINUITY\n#EXTINF:10,\nen1"));
	run("zh.m3u8", media("zh", 2));
	responses.set(base + "en0.vtt", vtt("Wrong time", 1));
	assert.match(run("zh0.vtt", vtt("原文")), /Z\+N\] 原文/);
	assert.match(run("zh1.vtt", vtt("只有中文", 1)), /Z\+T\] 只有中文/);
	assert.equal(requests.length, 2);
});
test("跨集后迟到的响应及重复回调不应混入新一集", () => {
	const { run, responses } = player();
	run("master.m3u8", master);
	responses.set(base + "en.m3u8", media("en", 2));
	run("zh.m3u8", media("zh", 2));
	let reply;
	responses.set(base + "en0.vtt", (cb) => (reply = cb));
	const outs = run("zh0.vtt", vtt("原文"), true);
	assert.equal(outs.length, 0);
	run("another.m3u8", master);
	reply(null, { status: 200 }, vtt("Old episode"));
	reply("timeout", null, "");
	assert.equal(outs.length, 1);
	assert.deepEqual(Object.keys(outs[0]), []);
	assert.match(run("zh0.vtt", vtt("新剧集")), /--P\] 新剧集/);
});
test("外部域名、不同字幕组、强制轨、英文单轨、非字幕资源不触发补取", () => {
	for (const sample of [
		master.replace('URI="zh.m3u8"', 'URI="https://other.example/zh.m3u8"'),
		master.replace('GROUP-ID="sub"', 'GROUP-ID="other"'),
		master.replace('URI="zh.m3u8"', 'FORCED=YES,URI="zh.m3u8"'),
		master
			.split("\n")
			.filter((x) => !x.includes("Chinese"))
			.join("\n"),
	]) {
		const { run, requests, rules } = player();
		run("master.m3u8", sample);
		run("video.m3u8", "#EXTM3U\n#EXTINF:10,\nfragment.m4s\n");
		run("en.m3u8", media("en", 2));
		assert.match(run("en0.vtt", vtt("Hello")), /E\+S\] Hello/);
		assert.equal(requests.length, 0);
		for (const [rule] of rules) for (const name of ["file.mp4", "file.m4s", "file.aac", "file.key", "file.ts"]) assert.ok(!rule.test(base + name));
	}
});
test("共用签名时精确还原目标，不把签名参数写入存储", () => {
	const { run, requests, responses, db } = player();
	const token = "?token=private-value";
	run("master.m3u8", master.replaceAll('.m3u8"', ".m3u8" + token + '"'));
	responses.set(base + "zh.m3u8" + token, media("zh", 2).replaceAll(".vtt", ".vtt" + token));
	run("en.m3u8" + token, media("en", 2).replaceAll(".vtt", ".vtt" + token));
	responses.set(base + "zh0.vtt" + token, vtt("你好"));
	assert.match(run("en0.vtt" + token, vtt("Hello")), /E\+A\] Hello\r\n你好/);
	assert.equal(requests.length, 2);
	assert.doesNotMatch(JSON.stringify(db), /private-value|token=|Cookie|Authorization/);
});
test("两轨签名不同时不复制另一轨的签名", () => {
	const { run, requests, db } = player();
	run("master.m3u8", master.replace('zh.m3u8"', 'zh.m3u8?token=private"'));
	run("en.m3u8", media("en", 2));
	assert.match(run("en0.vtt", vtt("English")), /E\+LU\] English/);
	assert.equal(requests.length, 0);
	assert.doesNotMatch(JSON.stringify(db), /private/);
});
test("HTTP 403 或无效字幕不应生成双语", () => {
	for (const [status, code] of [
		[403, "H403"],
		[200, "R"],
		[302, "H302"],
	]) {
		const { run, responses } = player();
		run("master.m3u8", master);
		responses.set(base + "zh.m3u8", media("zh", 2));
		run("en.m3u8", media("en", 2));
		responses.set(base + "zh0.vtt", (cb) => cb(null, { status: "HTTP/2 " + status }, "<html>broken</html>"));
		assert.equal(run("en0.vtt", vtt("Hello")), vtt("[AC11 E+" + code + "] Hello"));
	}
});
test("缓存满后，跳转取回对应时间，不能串用同槽位的旧台词", () => {
	const { run, responses, requests } = player();
	run("master.m3u8", master);
	responses.set(base + "zh.m3u8", media("zh", 24));
	run("en.m3u8", media("en", 24));
	for (const i of [0, 12, 0]) {
		responses.set(base + "zh" + i + ".vtt", vtt("台词" + i, i));
		assert.ok(run("en" + i + ".vtt", vtt("Test", i)).includes("E+A] Test\r\n台词" + i));
	}
	assert.equal(requests.length, 4);
});
test("脚本请求即使再次经过规则，也不会递归合并或多发请求", () => {
	const { run, requests, responses } = player();
	run("master.m3u8", master);
	responses.set(base + "zh.m3u8", (cb) => cb(null, { status: 200 }, run("zh.m3u8", media("zh", 2))));
	run("en.m3u8", media("en", 2));
	responses.set(base + "zh0.vtt", (cb) => cb(null, { status: 200 }, run("zh0.vtt", vtt("你好"))));
	assert.match(run("en0.vtt", vtt("Hello")), /E\+A\] Hello\r\n你好/);
	assert.equal(requests.length, 2);
});
test("中英分片起始序号不同、相对路径和跨域 CDN 的自动合并", () => {
	const { run, requests, responses } = player();
	const cdn = "https://cf.prd.media.h264.io/lang/";
	run("master.m3u8", master.replace('zh.m3u8"', cdn + 'zh.m3u8"'));
	responses.set(cdn + "zh.m3u8", media("zh", 2).replaceAll("zh0.vtt", "../sub/zh0.webvtt"));
	run("en.m3u8", media("en", 2));
	responses.set("https://cf.prd.media.h264.io/sub/zh0.webvtt", vtt("你好"));
	assert.match(run("en0.vtt", vtt("Hello")), /E\+A\] Hello\r\n你好/);
	assert.equal(requests.length, 2);
});
test("快进时上一片的边界轻微重叠不能挡住目标片的补取", () => {
	const { run, responses } = player();
	run("master.m3u8", master);
	responses.set(base + "zh.m3u8", media("zh", 2).replace("#EXTINF:10,", "#EXTINF:10.050,").replace("TARGETDURATION:10", "TARGETDURATION:11"));
	run("en.m3u8", media("en", 2));
	responses.set(base + "zh0.vtt", vtt("上一段"));
	responses.set(base + "zh1.vtt", vtt("下一段", 1));
	assert.match(run("en0.vtt", vtt("Before")), /E\+A\] Before\r\n上一段/);
	assert.match(run("en1.vtt", vtt("After", 1)), /E\+A\] After\r\n下一段/);
});
test("安装规则固定脚本版本并保持 TV10 的作用范围", () => {
	const { plugin, rules } = player();
	assert.equal(plugin.split("[MITM]")[1], player(10).plugin.split("[MITM]")[1]);
	assert.deepEqual(
		rules.map(([r]) => r.source),
		player(10).rules.map(([r]) => r.source),
	);
	const refs = [
		...plugin.matchAll(/script-path=https:\/\/raw\.githubusercontent\.com\/c0n2\/Universal\/([a-f0-9]{40})\/ac\/tv11\/HBO\.response\.js,/g),
	];
	assert.equal(refs.length, 2);
	assert.equal(refs[0][1], refs[1][1]);
});
