import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";

const base = "https://edge.e.hbo/demo/";
const tracks = [
	["en", "en-001", "English CC"],
	["zh", "zh-Hans-CN", "Chinese (Simplified)"],
	["trad", "zh-Hant", "Chinese (Traditional)"],
];
const master =
	"#EXTM3U\n" +
	tracks
		.map(
			([file, lang, name]) => '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="sub",NAME="' + name + '",LANGUAGE="' + lang + '",URI="' + base + file + '.m3u8"',
		)
		.join("\n") +
	'\n#EXT-X-STREAM-INF:BANDWIDTH=12345,SUBTITLES="sub"\nvideo.m3u8\n';
const media = (file, seq = 0, second = "") =>
	"#EXTM3U\n#EXT-X-TARGETDURATION:10\n#EXT-X-MEDIA-SEQUENCE:" + seq + "\n#EXTINF:10,\n" + base + file + "\n" + second + "#EXT-X-ENDLIST\n";
const two = (lang, seq) => media(lang + ".vtt", seq, "#EXTINF:10,\n" + lang + "2.vtt\n");
const vtt = (text, ticks, local = "00:00:00.000") =>
	"WEBVTT\n" +
	(ticks === undefined ? "" : "X-TIMESTAMP-MAP=LOCAL:" + local + ",MPEGTS:" + ticks + "\n") +
	"\n00:00:01.000 --> 00:00:03.000 align:start\n" +
	text +
	"\n\n";

function player(version = 10) {
	const dir = "ac/tv" + version + "/";
	const rules = fs
		.readFileSync(dir + "AC-HBO-TV" + version + ".plugin", "utf8")
		.split("\n")
		.filter((x) => x.startsWith("http-response"))
		.map((x) => [new RegExp(x.split(" ")[1]), x.split("script-path=")[1].split(",")[0].split("/").pop()]);
	const db = {},
		requests = [];
	let now = Date.now(),
		rejectWrites = false;
	function run(path, body) {
		const url = path.startsWith("https:") ? path : base + path;
		const selected = rules.filter(([rule]) => rule.test(url));
		assert.equal(selected.length, 1, url);
		const outputs = [];
		vm.runInNewContext(
			fs.readFileSync(dir + selected[0][1], "utf8"),
			{
				Date: { now: () => now },
				$loon: "1",
				$request: { url, headers: { "User-Agent": "AppleCoreMedia/1.0 (AppleTV; CPU OS 18_0)" } },
				$response: { body },
				$persistentStore: {
					read: (k) => db[k] ?? null,
					write: (v, k) => {
						if (rejectWrites) return false;
						db[k] = v;
						return true;
					},
				},
				$httpClient: {
					get: (req, cb) => {
						requests.push(req.url ?? req);
						cb("timeout", null, "");
					},
				},
				$done: (r) => outputs.push(r),
			},
			{ timeout: 1500 },
		);
		assert.equal(outputs.length, 1);
		if (version >= 9) {
			assert.deepEqual(requests, []);
			if (path.includes(".m3u8")) assert.deepEqual(Object.keys(outputs[0]), []);
		}
		return outputs[0].body ?? body;
	}
	return { run, db, requests, rules, advance: (ms) => (now += ms), block: () => (rejectWrites = true) };
}
test("TV8 英文清单超时后沿用原地址，切简中再切回英文", () => {
	const { run, requests, advance } = player(8);
	const en = run("master.m3u8", master).match(/URI="([^"]+en\.m3u8[^"]*)"/)[1];
	assert.match(en, /subtype=Official/);
	const plain = media("en.vtt");
	assert.equal(run(en, plain), plain);
	assert.match(run("en.vtt", vtt("Hello")), /\[AC8 OWAITP\] Hello/);
	run("zh.m3u8", media("zh.vtt"));
	assert.match(run("zh.vtt", vtt("你好")), /\[AC8 OCS\] 你好/);
	advance(20000);
	assert.match(run("en.vtt", vtt("Hello")), /\[AC8 OCP\] Hello/);
	assert.deepEqual(requests, [base + "zh.m3u8"]);
});
function switchTrack(version, enSeq, zhSeq, enClock, zhClock) {
	const { run } = player(version);
	run("master.m3u8", master);
	run("en.m3u8", two("en", enSeq));
	run("en.vtt", vtt("Hello", enClock));
	run("zh.m3u8", two("zh", zhSeq));
	return run("zh.vtt", vtt("你好", zhClock));
}
test("TV9 同一时段但不同起始序号时漏配", () => {
	assert.match(switchTrack(9, 40, 77, 0, 0), /Z\+S\] 你好/);
});
test("TV9 局部时间相同但媒体时钟相差五秒时误配", () => {
	assert.match(switchTrack(9, 40, 40, 0, 450000), /Z\+C\] Hello\n你好/);
});
test("TV10 同一时段不同序号仍能合并", () => {
	assert.match(switchTrack(10, 40, 77, 0, 0), /Z\+C\] Hello\n你好/);
});
test("TV10 时间映射相差五秒时保留单语", () => {
	assert.match(switchTrack(10, 40, 40, 0, 450000), /Z\+N\] 你好/);
});
for (const first of ["en", "zh"]) {
	test("原生单文件双向配对、英文在上、保留时间行 " + first, () => {
		const { run, advance } = player();
		run("master.m3u8", master);
		const second = first === "en" ? "zh" : "en";
		const data = { en: "Hello", zh: "你好" };
		run(first + ".m3u8", media(first + ".vtt"));
		const original = vtt(data[first]);
		assert.match(run(first + ".vtt", original), /1S\]/);
		advance(20000);
		run(second + ".m3u8", media(second + ".vtt"));
		const input = vtt(data[second]).replace("\n\n00:", "\n\nNOTE ignore\n\n32\n00:").replaceAll("\n", "\r\n");
		const code = second === "en" ? "E1C" : "Z1C";
		assert.equal(run(second + ".vtt", input), input.replace(data[second], "[AC10 " + code + "] Hello\r\n你好"));
		assert.match(run(first + ".vtt", original), /1C\] Hello\n你好/);
	});
}
test("没有另一轨的同时间片段时不会错配", () => {
	const { run } = player();
	run("master.m3u8", master);
	run("en.m3u8", two("en", 3));
	run("en.vtt", vtt("Wrong line"));
	run("zh.m3u8", two("zh", 3));
	assert.match(run("zh2.vtt", vtt("你好")), /Z\+W\] 你好/);
});
test("时间映射的本地起点和 33 位回绕", () => {
	const { run } = player();
	run("master.m3u8", master);
	run("en.m3u8", media("en.vtt"));
	run("en.vtt", vtt("Hello", 2 ** 33 - 9000));
	run("zh.m3u8", media("zh.vtt"));
	assert.match(run("zh.vtt", vtt("你好", 90000, "00:00:01.100")), /Z1C\] Hello\n你好/);
	assert.match(run("zh.vtt", vtt("你好")), /Z1T\] 你好/);
	assert.match(run("zh.vtt", vtt("你好", "?")), /Z1T\] 你好/);
});
test("跨集、过期、简繁隔离", () => {
	const { run, advance } = player();
	run("master.m3u8", master);
	run("zh.m3u8", media("zh.vtt"));
	run("zh.vtt", vtt("简体"));
	run("trad.m3u8", media("trad.vtt"));
	run("trad.vtt", vtt("繁體"));
	run("en.m3u8", media("en.vtt"));
	assert.match(run("en.vtt", vtt("Hello")), /E1C\] Hello\n简体/);
	advance(180001);
	assert.match(run("en.vtt", vtt("Hello")), /E1W\] Hello/);
	run("other.m3u8", master);
	run("zh.m3u8", media("zh.vtt"));
	assert.match(run("zh.vtt", vtt("另一集")), /Z1S\] 另一集/);
});
test("空片段计入时长，分片长度不同仍可合并", () => {
	const { run } = player();
	run("master.m3u8", master);
	run("en.m3u8", two("en", 7).replace("en.vtt", "empty.vtt"));
	run("en2.vtt", vtt("Hello", 900000));
	run("zh.m3u8", media("zh.vtt", 20, "#EXTINF:5,\nzh2.vtt\n#EXTINF:10,\nzh3.vtt\n").replace("#EXTINF:10,", "#EXTINF:5,"));
	assert.match(run("zh.vtt", vtt("错误", 900000)), /Z\+W\] 错误/);
	assert.match(run("zh3.vtt", vtt("你好", 900000)), /Z\+C\] Hello\n你好/);
});
test("不同字幕组或不连续点不混合", () => {
	const { run } = player();
	run("master.m3u8", master.replace('GROUP-ID="sub"', 'GROUP-ID="other"'));
	run("en.m3u8", media("en.vtt"));
	run("en.vtt", vtt("Hello"));
	run("zh.m3u8", media("zh.vtt"));
	assert.match(run("zh.vtt", vtt("你好")), /Z1G\] 你好/);
	run("master.m3u8", master);
	run("en.m3u8", media("en.vtt"));
	run("en.vtt", vtt("Hello"));
	run("zh.m3u8", media("zh.vtt").replace("#EXTINF:", "#EXT-X-DISCONTINUITY\n#EXTINF:"));
	assert.match(run("zh.vtt", vtt("你好")), /Z1T\] 你好/);
});
test("播放器更新签名时按唯一地址识别，不保留签名和播放地址", () => {
	const { run, db } = player();
	run("master.m3u8?token=secret", master);
	run("en.m3u8?token=secret", media("en.vtt?token=secret"));
	run("en.vtt?token=new", vtt("Hello"));
	run("zh.m3u8", media("zh.vtt"));
	assert.match(run("zh.vtt", vtt("你好")), /Z1C\] Hello\n你好/);
	assert.doesNotMatch(JSON.stringify(db), /secret|https:\/\/|token=/);
});
test("地址有歧义或字幕语言参数不匹配时保留单语", () => {
	const { run } = player();
	run("master.m3u8", master);
	run("en.m3u8", media("file.vtt?lang=en"));
	assert.match(run("file.vtt?lang=zh", vtt("你好")), /--P\] 你好/);
	run("en.m3u8", media("file.vtt?token=x"));
	run("zh.m3u8", media("file.vtt?token=y"));
	assert.match(run("file.vtt?token=z", vtt("你好")), /--P\] 你好/);
});
test("英文单轨不发起翻译，存储失败时仍显示原文", () => {
	const { run, block } = player();
	run(
		"master.m3u8",
		master
			.split("\n")
			.filter((s) => !s.includes("Chinese"))
			.join("\n"),
	);
	run("en.m3u8", media("en.vtt"));
	block();
	assert.match(run("en.vtt", vtt("Hello")), /E1F\] Hello/);
});
test("规则只涉及清单和 WebVTT，视频、音频、空字幕与非法格式原样通过", () => {
	const { run, rules } = player();
	for (const [pattern, file] of rules) {
		for (const path of ["a.mp4", "a.m4s", "a.ts", "a.aac", "a.key", "video.m4s?x=.vtt"]) assert.ok(!pattern.test(base + path));
		assert.ok(!pattern.test("https://other.example/a.m3u8"));
		assert.doesNotMatch(fs.readFileSync("ac/tv10/" + file, "utf8"), /\$httpClient|fetch\(|subtype=|\$notification|console\./);
	}
	const video = "#EXTM3U\n#EXTINF:10,\na.m4s\n";
	assert.equal(run("video.m3u8", video), video);
	for (const text of ["WEBVTT\n\n", "error", "WEBVTT\n\nNOTE test\n" + vtt("ignored").slice(8)]) assert.equal(run("en.vtt", text), text);
});
test("不同 CDN、相对路径和多段 WebVTT 仍按时间合并，忽略强制字幕", () => {
	const { run } = player();
	run(
		"https://manifests.api.hbo.com/play/master.m3u8",
		master.replace(base + "zh.m3u8", "https://cf.prd.media.h264.io/sub/zh.m3u8").replace('LANGUAGE="zh-Hant"', 'FORCED=YES,LANGUAGE="zh-Hans"'),
	);
	run("en.m3u8", media("en.vtt").replace(base + "en.vtt", "../demo/en.vtt"));
	run("en.vtt", vtt("Hello") + "00:00:04.000 --> 00:00:05.000\nBye\n\n");
	run("trad.m3u8", media("trad.vtt"));
	assert.match(run("trad.vtt", vtt("忽略")), /--P\]/);
	run("https://cf.prd.media.h264.io/sub/zh.m3u8", media("zh.vtt").replace(base + "zh.vtt", "./zh.webvtt"));
	const output = run("https://cf.prd.media.h264.io/sub/zh.webvtt", vtt("你好") + "00:00:04.000 --> 00:00:05.000\n再见\n\n");
	assert.match(output, /Z1C\] Hello\n你好/);
	assert.match(output, /Z1C\] Bye\n再见/);
});
test("安装文件固定脚本提交，主机范围与 TV9 一致", () => {
	const plugin = fs.readFileSync("ac/tv10/AC-HBO-TV10.plugin", "utf8");
	assert.equal(plugin.split("[MITM]")[1], fs.readFileSync("ac/tv9/AC-HBO-TV9.plugin", "utf8").split("[MITM]")[1]);
	const scripts = [...plugin.matchAll(/script-path=https:\/\/raw\.githubusercontent\.com\/c0n2\/Universal\/([a-f0-9]{40})\/ac\/tv10\/([^,]+)/g)];
	assert.equal(scripts.length, 2);
	assert.equal(scripts[0][1], scripts[1][1]);
	assert.deepEqual(
		scripts.map((x) => x[2]),
		["Manifest.response.bundle.js", "Composite.Subtitles.response.bundle.js"],
	);
});
