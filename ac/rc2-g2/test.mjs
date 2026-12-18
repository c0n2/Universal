import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { execFileSync } from "node:child_process";

const host = "https://edge.e.hbo/sample/";
const master =
	'#EXTM3U\n#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s",NAME="English CC",LANGUAGE="en-001",URI="en.m3u8?token=private"\n#EXT-X-STREAM-INF:SUBTITLES="s",BANDWIDTH=500\nvideo.m3u8\n';
const add = (line) => master.replace("#EXT-X-STREAM-INF", '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s",' + line + "\n#EXT-X-STREAM-INF");
const chinese = add('LANGUAGE="zh-Hans",NAME="Chinese (Simplified)",URI="zh.m3u8?token=zh"');
const list = (l) => "#EXTM3U\n#EXTINF:600,\n" + l + "0.vtt\n#EXTINF:600,\n" + l + "1.vtt\n#EXT-X-ENDLIST\n";
const time = (t) => new Date(t * 1000).toISOString().slice(11, 23);
const vtt = (lines) =>
	"WEBVTT\r\nX-TIMESTAMP-MAP=MPEGTS:0,LOCAL:00:00:00.000\r\n\r\n" +
	lines.map((line, i) => i + 1 + "\r\n" + time(i * 3) + " --> " + time(i * 3 + 2) + " align:start\r\n" + line + "\r\n\r\n").join("");
function player(script, respond) {
	const code = new vm.Script(fs.readFileSync(script, "utf8"));
	const db = new Map(),
		requests = [],
		timers = new Map();
	let now = 100000;
	function run(path, body, async = false) {
		const outputs = [];
		code.runInNewContext(
			{
				$loon: "1",
				$request: { url: host + path, headers: { Cookie: "secret", Authorization: "secret" } },
				$response: { body },
				Date: { now: () => now },
				setTimeout: (fn, ms) => {
					timers.set(fn, ms);
					return fn;
				},
				clearTimeout: (key) => timers.delete(key),
				$persistentStore: {
					read: (k) => db.get(k),
					write: (v, k) => {
						db.set(k, v);
						return true;
					},
				},
				$httpClient: {
					get: (req, cb) => {
						requests.push(req);
						if (req.url.startsWith(host)) {
							const file = req.url.slice(host.length);
							if (file === "en.m3u8?token=private") return cb(null, { status: 200 }, list("en"));
							if (file === "zh.m3u8?token=zh") return cb(null, { status: 200 }, list("zh"));
							if (file === "zh0.vtt") return cb(null, { status: 200 }, vtt(["官方中文"]));
							return cb("timeout");
						}
						respond(req, cb);
					},
				},
				$done: (result) => outputs.push(result.body ?? body),
			},
			{ timeout: 1500 },
		);
		if (async) return outputs;
		assert.equal(outputs.length, 1);
		return outputs[0];
	}
	return {
		run,
		requests,
		timers,
		advance: (ms) => (now += ms),
		start: (m = master) => {
			run("master.m3u8", m);
			run("en.m3u8?token=private", list("en"));
		},
	};
}
const old = "ac/rc2-tv/HBO.Google.loon.js",
	loon = "ac/rc2-g2/HBO.Google.loon.js",
	compat = "ac/rc2-g2/HBO.Google.compat.js";
const sample = ["Hello", "Good morning", "Where are you?"];
const result = (lines) => JSON.stringify([lines.map((value) => [value])]);
const mixed = (req, cb) => cb(null, { status: 200 }, result(["你好 [001] 早上好 ", "【002】你在哪里？"]));
test("RC2 的英文单轨在混合括号与超过 80 条时均丢失整段翻译", () => {
	const p = player(old, mixed);
	p.start();
	assert.equal(p.run("en0.vtt", vtt(sample)), vtt(sample));
	const large = vtt(Array(90).fill("Hello"));
	assert.equal(p.run("en1.vtt", large), large);
	assert.equal(p.requests.length, 1);
});
for (const script of [loon, compat]) {
	test(script + " 混合括号后英文在上、中文在下且保留时间和样式", () => {
		const p = player(script, mixed);
		p.start();
		assert.equal(p.run("en0.vtt", vtt(sample)), vtt(["Hello\r\n你好", "Good morning\r\n早上好", "Where are you?\r\n你在哪里？"]));
		assert.equal(p.requests.length, 1);
		const req = p.requests[0];
		assert.equal(new URL(req.url).searchParams.get("q"), "Hello [001] Good morning [002] Where are you?");
		assert.doesNotMatch(JSON.stringify(req), /private|secret|\.hbo|user-agent/i);
		assert.equal(req.timeout, script === loon ? 5800 : 6);
	});
	test(script + " 官方简中直接合成，不把字幕发往翻译服务", () => {
		const p = player(script, () => {});
		p.start(chinese);
		assert.equal(p.run("en0.vtt", vtt(["Hello"])), vtt(["Hello\r\n官方中文"]));
		assert.ok(p.requests.every((req) => req.url.startsWith(host)));
	});
}
function replyFor(req, cb) {
	const q = new URL(req.url).searchParams.get("q");
	const translated = q
		.replace(/Hello/g, "你好")
		.replace(/\[(\d{3})\]/g, (_, digits) => "【" + digits.replace(/\d/g, (d) => String.fromCharCode(65296 + Number(d))) + "】");
	cb(null, { status: 200 }, result([translated]));
}
test("长分片分批处理、并发限定为二、逆序和重复回调保留原始句序", () => {
	const queue = [];
	const p = player(loon, (req, cb) =>
		queue.push(() => {
			replyFor(req, cb);
			cb("timeout");
		}),
	);
	p.start();
	const input = Array.from({ length: 95 }, (_, i) => "Hello " + i);
	const outputs = p.run("en0.vtt", vtt(input), true);
	assert.equal(queue.length, 2);
	while (queue.length) {
		assert.ok(queue.length <= 2);
		queue.pop()();
	}
	assert.equal(p.requests.length, 4);
	assert.equal(outputs.length, 1);
	assert.equal(outputs[0], vtt(input.map((x, i) => x + "\r\n你好 " + i)));
	assert.equal(p.timers.size, 0);
});
test("超长编码不超过批次长度，八批后保留原文", () => {
	const p = player(loon, replyFor);
	p.start();
	const input = Array(9).fill("Hello" + "é".repeat(300));
	const output = p.run("en0.vtt", vtt(input));
	assert.equal(p.requests.length, 8);
	assert.equal(output.match(/你好/g).length, 8);
	assert.ok(output.includes("[G2 LIMIT] Hello"));
	assert.ok(p.requests.every((r) => r.url.length < 3200));
});
test("有一行网址时不向 Google 提交该行，其他句子正常翻译", () => {
	const p = player(loon, replyFor);
	p.start();
	const out = p.run("en0.vtt", vtt(["Hello", "https://example.org/private", "Hello again"]));
	assert.match(out, /\[G2 SKIP\] https:/);
	assert.equal(out.match(/你好/g).length, 2);
	assert.doesNotMatch(JSON.stringify(p.requests), /private/);
});
test("错序批次不串行且不影响下一批", () => {
	let k = 0;
	const p = player(loon, (r, cb) => {
		if (k++ === 0) cb(null, { status: 200 }, result(["甲[002]乙[001]丙"]));
		else replyFor(r, cb);
	});
	p.start();
	const out = p.run("en0.vtt", vtt(Array(32).fill("Hello")));
	assert.equal(out.match(/\[G2 ALIGN\]/g).length, 30);
	assert.equal(out.match(/你好/g).length, 2);
});
test("超时仅提交一次，已翻译批次仍保留，迟到的响应无效", () => {
	let cb;
	const p = player(loon, (req, reply) => {
		if (!cb) cb = reply;
		else replyFor(req, reply);
	});
	p.start();
	const outputs = p.run("en0.vtt", vtt(Array(31).fill("Hello")), true);
	assert.equal(outputs.length, 0);
	assert.equal([...p.timers.values()][0], 6600);
	[...p.timers.keys()][0]();
	assert.equal(outputs.length, 1);
	assert.ok(outputs[0].includes("[G2 WAIT] Hello"));
	assert.ok(outputs[0].includes("Hello\r\n你好"));
	cb(null, { status: 200 }, result(["迟到"]));
	assert.equal(outputs.length, 1);
});
test("请求在 5 秒后才返回时仍能合并", () => {
	const p = player(loon, (req, cb) => {
		p.advance(5010);
		replyFor(req, cb);
	});
	p.start();
	assert.equal(p.run("en0.vtt", vtt(["Hello"])), vtt(["Hello\r\n你好"]));
});
for (const [err, status, data, reason] of [
	["timeout", null, "", "WAIT"],
	["offline", null, "", "NET"],
	["refused", 403, "", "H403"],
	[null, 429, "", "H429"],
	[null, 200, "<html>", "DATA"],
	[null, 200, result(["甲[002]乙[001]丙"]), "ALIGN"],
]) {
	test("保留英文并标注 " + reason, () => {
		const p = player(loon, (req, cb) => cb(err, { status }, data));
		p.start();
		const output = p.run("en0.vtt", vtt(sample));
		assert.equal(output, vtt(sample.map((x) => "[G2 " + reason + "] " + x)));
		if (reason === "H429") {
			p.run("en1.vtt", vtt(sample));
			assert.equal(p.requests.length, 1);
		}
	});
}
test("强制短字幕和关联语言不冒充完整中文轨，正式中文清单超时不外发", () => {
	for (const m of [
		add('LANGUAGE="zh-Hans",NAME="Chinese",URI="forced.m3u8",FORCED=YES'),
		master.replace('NAME="English CC"', 'NAME="English CC",ASSOC-LANGUAGE="zh"'),
	]) {
		const p = player(loon, replyFor);
		p.start(m);
		assert.equal(p.run("en0.vtt", vtt(["Hello"])), vtt(["Hello\r\n你好"]));
	}
	const p = player(loon, replyFor);
	p.start(chinese.replace("zh.m3u8", "unavailable.m3u8"));
	assert.doesNotMatch(p.run("en0.vtt", vtt(["Hello"])), /你好/);
	assert.ok(p.requests.every((r) => r.url.startsWith(host)));
});
test("同一时段的字幕已换集时不混入过期译文", () => {
	let reply;
	const p = player(loon, (req, cb) => (reply = cb));
	p.start();
	const output = p.run("en0.vtt", vtt(["Hello"]), true);
	p.run("different.m3u8", master);
	reply(null, { status: 200 }, result(["旧译文"]));
	assert.equal(output[0], vtt(["[G2 X] Hello"]));
});
for (const ext of ["plugin", "srmodule", "stoverride"])
	test("G2 " + ext + " 仅替换 HBO 的脚本和字幕超时，保持 Disney+ 等规则", () => {
		const stem = "AC-Universal-TV-RC2-Google";
		const prev = fs.readFileSync("ac/rc2-tv/" + stem + "." + ext, "utf8");
		const next = fs.readFileSync("ac/rc2-g2/" + stem + "-G2." + ext, "utf8");
		const client = ext === "plugin" ? "loon" : "compat";
		const urls = next.match(/https:\/\/raw\.githubusercontent\.com\/c0n2\/Universal\/[a-f0-9]{40}\/ac\/rc2-g2\/HBO\.Google\.(?:loon|compat)\.js/g);
		assert.equal(urls.length, ext === "stoverride" ? 1 : 2);
		assert.equal(new Set(urls).size, 1);
		assert.ok(urls[0].endsWith("." + client + ".js"));
		const reverted = next
			.replaceAll(
				urls[0],
				"https://raw.githubusercontent.com/c0n2/Universal/5331c6359bece667671fb2d928f6e60faf044da9/ac/rc2-tv/HBO.Google." + client + ".js",
			)
			.replace("TV RC2-Google G2", "TV RC2-Google")
			.replaceAll("AC-HBO-RC2-G2", "AC-HBO-RC2-Google")
			.replace("timeout=8", "timeout=4")
			.replace("timeout: 8", "timeout: 4");
		assert.equal(reverted, prev);
		if (ext === "stoverride") {
			const conf = JSON.parse(execFileSync("python3", ["-c", "import json,yaml,sys;print(json.dumps(yaml.safe_load(sys.stdin)))"], { input: next }));
			assert.deepEqual(
				conf.http.script.filter((item) => item.name === "AC-HBO-RC2-G2").map((item) => item.timeout),
				[4, 8],
			);
		} else assert.match(next, /AC-HBO-RC2-G2-VTT.*timeout=8/);
	});
