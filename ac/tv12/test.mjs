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

function player(version = 12) {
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
	function run(path, body, delayed = false, extra = {}) {
		const url = path.startsWith("https:") ? path : base + path;
		const selected = rules.filter(([rule]) => rule.test(url));
		assert.equal(selected.length, 1, url);
		const outputs = [];
		vm.runInNewContext(
			fs.readFileSync(dir + selected[0][1], "utf8"),
			{
				Date: { now: () => now },
				$loon: "1",
				$request: { url, headers: { "User-Agent": "AppleCoreMedia", Cookie: "private", Authorization: "secret", Range: "bytes=0-", ...extra } },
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
const signed = master.replace('en.m3u8"', 'en.m3u8?token=english-only"').replace('zh.m3u8"', 'zh.m3u8?token=china-only"');
const en = "en.m3u8?token=english-only",
	zh = "zh.m3u8?token=china-only";
test("TV11 重现首播 LU，手动切轨后两种语言均命中缓存", () => {
	const { run, requests } = player(11);
	run("master.m3u8", signed);
	run(en, media("en", 2));
	assert.match(run("en0.vtt", vtt("Hello")), /E\+LU\] Hello/);
	assert.equal(requests.length, 0);
	run(zh, media("zh", 2));
	assert.match(run("zh0.vtt", vtt("你好")), /Z\+C\] Hello\r\n你好/);
	assert.match(run("en0.vtt", vtt("Hello")), /E\+C\] Hello\r\n你好/);
});
for (const version of [11, 12])
	test("TV" + version + " 快进后播放器与补取同时请求英文，检查是否静默放行", () => {
		const { run, responses } = player(version);
		run("master.m3u8", master);
		responses.set(base + "zh.m3u8", media("zh"));
		run("en.m3u8", media("en"));
		let reply;
		responses.set(base + "en180.vtt", (cb) => (reply = cb));
		const pending = run("zh180.vtt", vtt("目标", 180), true);
		assert.equal(pending.length, 0);
		const input = vtt("After", 180);
		const direct = run("en180.vtt", input);
		if (version === 11) assert.equal(direct, input);
		else assert.match(direct, /E\+C\] After\r\n目标/);
		reply(null, { status: 200 }, input);
		assert.equal(pending.length, 1);
	});
for (const first of ["en", "zh"])
	test("TV12 两条清单签名独立时首次只选 " + first + "，三十分钟后仍按时段补齐", () => {
		const { run, responses, requests, advance, db } = player();
		const other = first === "en" ? "zh" : "en";
		responses.set(base + zh, media("zh"));
		responses.set(base + en, media("en"));
		run("master.m3u8", signed);
		run(first === "en" ? en : zh, media(first));
		for (const index of [0, 180]) {
			if (index) advance(300000);
			const line = { en: index ? "Later" : "Hello", zh: index ? "后来" : "你好" };
			const path = first + index + ".vtt";
			responses.set(base + other + index + ".vtt", vtt(line[other], index));
			const output = run(path, vtt(line[first], index));
			assert.ok(output.includes("+A] " + line.en + "\r\n" + line.zh), output);
			assert.match(run(path, vtt(line[first], index)), /\+C\]/);
		}
		assert.deepEqual(
			requests
				.map((r) => r.url)
				.filter((u) => u.includes(".m3u8"))
				.sort(),
			[base + zh, base + en].sort(),
		);
		assert.equal(requests.length, 4);
		assert.doesNotMatch(JSON.stringify(db), /english-only|china-only|token=|Cookie|Authorization/);
	});
test("TV12 在同一签名下保留不同的语言参数和顺序，绝不拼接未知签名", () => {
	const { run, requests, responses, db } = player();
	run("master.m3u8", master);
	responses.set(
		base + "zh.m3u8",
		media("zh", 2).replace("zh0.vtt", "zh0.vtt?lang=zh&signature=hidden").replace("zh1.vtt", "zh1.vtt?signature=other-secret"),
	);
	run("en.m3u8", media("en", 2).replace("en0.vtt", "en0.vtt?signature=hidden&lang=en").replace("en1.vtt", "en1.vtt?signature=hidden"));
	responses.set(base + "zh0.vtt?lang=zh&signature=hidden", vtt("你好"));
	assert.match(run("en0.vtt?signature=hidden&lang=en", vtt("Hello")), /E\+A\] Hello\r\n你好/);
	assert.match(run("en1.vtt?signature=hidden", vtt("Later", 1)), /E\+Q\] Later/);
	assert.equal(requests.length, 2);
	assert.doesNotMatch(JSON.stringify(db), /hidden|other-secret/);
});
test("英文单轨的 E+S 不应触发额外请求，繁体和强制简中不会参与配对", () => {
	for (const [i, input] of [
		signed
			.split("\n")
			.filter((x) => !x.includes("Chinese"))
			.join("\n"),
		signed
			.split("\n")
			.filter((x) => !x.includes("Simplified"))
			.join("\n"),
		signed.replace('NAME="Chinese (Simplified)"', 'FORCED=YES,NAME="Chinese (Simplified)"'),
		signed.replace('GROUP-ID="sub"', 'GROUP-ID="other"'),
		signed.replace(zh, "https://other.example/zh.m3u8?test=1"),
	].entries()) {
		const { run, requests } = player();
		run("master.m3u8", input);
		run(en, media("en", 2));
		assert.equal(run("en0.vtt", vtt("Hello")), vtt("[AC12 E+" + ["S0", "ST", "ST", "SG", "ST"][i] + "] Hello"));
		assert.equal(requests.length, 0);
	}
});
test("一份中文清单具有单独参数，只预读这一份，原始地址不增删参数", () => {
	const { run, requests, responses, db } = player();
	const uri = "zh.m3u8?test=opaque%2f1&test=k%3D%3D&mode=zh";
	const data = master.replace("zh.m3u8", uri);
	responses.set(base + uri, media("zh", 2));
	run("master.m3u8", data);
	run("master.m3u8", data);
	run("en.m3u8", media("en", 2));
	assert.deepEqual(
		requests.map((r) => r.url),
		[base + uri],
	);
	assert.doesNotMatch(JSON.stringify(db), /opaque|test=|mode=/);
	responses.set(base + "zh0.vtt", vtt("你好"));
	assert.match(run("en0.vtt", vtt("Hello")), /E\+A\] Hello\r\n你好/);
});
test("两份预读并发、逆序和重复回调都只结束一次", () => {
	const { run, responses, requests } = player();
	let replyE, replyZ;
	responses.set(base + en, (cb) => (replyE = cb));
	responses.set(base + zh, (cb) => (replyZ = cb));
	const out = run("master.m3u8", signed, true);
	assert.equal(requests.length, 2);
	assert.equal(out.length, 0);
	replyE(null, { status: 200 }, media("en", 2));
	replyE("timeout");
	assert.equal(out.length, 0);
	replyZ(null, { status: 200 }, media("zh", 2));
	replyZ("timeout");
	assert.equal(out.length, 1);
	assert.deepEqual(Object.keys(out[0]), []);
	for (const req of requests) {
		assert.equal(req["auto-redirect"], false);
		assert.equal(req["auto-cookie"], false);
		assert.ok(req.timeout <= 1500);
		assert.deepEqual(Object.keys(req.headers).sort(), ["User-Agent", "X-AC-Subrequest"]);
	}
	responses.set(base + "zh0.vtt", vtt("你好"));
	assert.match(run("en0.vtt", vtt("Hello")), /E\+A\] Hello\r\n你好/);
});
test("预读超时不影响手动切换，保留 TV10 和 TV11 实机通过的两向合并", () => {
	const { run, requests } = player();
	run("master.m3u8", signed);
	run(en, media("en", 2));
	assert.match(run("en0.vtt", vtt("Hello")), /E\+LWAIT\] Hello/);
	run(zh, media("zh", 2));
	assert.match(run("zh0.vtt", vtt("你好")), /Z\+C\] Hello\r\n你好/);
	assert.match(run("en0.vtt", vtt("Hello")), /E\+C\] Hello\r\n你好/);
	assert.equal(requests.length, 2);
});
test("旧剧集迟到的清单不会覆盖当前剧集", () => {
	const { run, responses } = player();
	let replyZ;
	responses.set(base + zh, (cb) => (replyZ = cb));
	const old = run("master.m3u8", signed, true);
	run("other.m3u8", master);
	responses.set(base + "zh.m3u8", media("zh", 2));
	run("en.m3u8", media("en", 2));
	replyZ(null, { status: 200 }, media("old", 2));
	assert.equal(old.length, 1);
	responses.set(base + "zh0.vtt", vtt("新剧集"));
	assert.match(run("en0.vtt", vtt("New")), /E\+A\] New\r\n新剧集/);
});
test("跳转期间已换集的回调只标明失效，不合并过时期的内容", () => {
	const { run, responses } = player();
	run("master.m3u8", master);
	responses.set(base + "zh.m3u8", media("zh", 2));
	run("en.m3u8", media("en", 2));
	let done;
	responses.set(base + "zh0.vtt", (cb) => (done = cb));
	const first = run("en0.vtt", vtt("Old"), true);
	run("new.m3u8", master);
	done(null, { status: 200 }, vtt("旧台词"));
	assert.equal(first[0].body, vtt("[AC12 E+X] Old"));
});
test("普通同签名清单继续按需加载，内部请求再进规则不递归", () => {
	const { run, responses, requests } = player();
	const q = "?token=shared";
	run("master.m3u8", master.replaceAll('.m3u8"', ".m3u8" + q + '"'));
	assert.equal(requests.length, 0);
	const fetchViaLoon = (uri, data) =>
		responses.set(base + uri, (cb) => {
			const req = requests.at(-1);
			const inner = run(uri, data, false, req.headers);
			assert.equal(inner, data);
			cb(null, { status: 200 }, inner);
		});
	fetchViaLoon("zh.m3u8" + q, media("zh", 2));
	run("en.m3u8" + q, media("en", 2));
	fetchViaLoon("zh0.vtt", vtt("你好"));
	assert.match(run("en0.vtt", vtt("Hello")), /E\+A\] Hello\r\n你好/);
	assert.equal(requests.length, 2);
});
test("清单被拒绝和分片被拒绝能分开定位，拒绝时保留原文", () => {
	const { run, responses } = player();
	responses.set(base + zh, (cb) => cb("rejected", { status: 403 }, ""));
	run("master.m3u8", signed);
	run(en, media("en", 2));
	assert.match(run("en0.vtt", vtt("Hello")), /E\+LH403\] Hello/);
	run(zh, media("zh", 2));
	responses.set(base + "zh1.vtt", (cb) => cb("rejected", { status: 403 }, ""));
	assert.match(run("en1.vtt", vtt("Later", 1)), /E\+H403\] Later/);
});
test("时间映射和本地缓存异常时标明原因，仍然保留台词", () => {
	const { run, db, responses } = player();
	run("master.m3u8", master);
	responses.set(base + "zh.m3u8", media("zh", 2));
	run("en.m3u8", media("en", 2));
	assert.match(run("en0.vtt", vtt("Hello").replace("MPEGTS:0", "MPEGTS:?")), /--T\] Hello/);
	db["AC.TV12.Z"] = "{";
	assert.match(run("en0.vtt", vtt("Hello")), /--J\] Hello/);
});
test("播放器和补取并发时采用播放器清单，迟到的旧清单不能覆盖", () => {
	const { run, responses } = player();
	run("master.m3u8", master);
	let reply;
	responses.set(base + "zh.m3u8", (cb) => (reply = cb));
	const first = run("en.m3u8", media("en", 2), true);
	run("zh.m3u8", media("zh", 2));
	reply(null, { status: 200 }, media("old", 2));
	assert.equal(first.length, 1);
	responses.set(base + "zh0.vtt", vtt("你好"));
	assert.match(run("en0.vtt", vtt("Hello")), /E\+A\] Hello\r\n你好/);
});
test("TV12 的两条规则固定同一脚本提交，沿用 TV11 的主机与媒体范围", () => {
	const { plugin, rules } = player();
	const old = player(11);
	assert.equal(plugin.split("[MITM]")[1], old.plugin.split("[MITM]")[1]);
	assert.deepEqual(
		rules.map(([r]) => r.source),
		old.rules.map(([r]) => r.source),
	);
	const pins = [
		...plugin.matchAll(/script-path=https:\/\/raw\.githubusercontent\.com\/c0n2\/Universal\/([a-f0-9]{40})\/ac\/tv12\/HBO\.response\.js,/g),
	];
	assert.equal(pins.length, 2);
	assert.equal(pins[0][1], pins[1][1]);
});
