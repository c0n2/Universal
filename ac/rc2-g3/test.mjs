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
				Date: { now: () => now, parse: Date.parse },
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
		db,
		tick: () => {
			const [fn, ms] = [...timers].sort((a, b) => a[1] - b[1])[0];
			timers.delete(fn);
			for (const [key, value] of timers) timers.set(key, value - ms);
			now += ms;
			fn();
		},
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
	loon = "ac/rc2-g3/HBO.Google.loon.js",
	compat = "ac/rc2-g3/HBO.Google.compat.js";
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
		assert.equal(output, vtt(sample.map((x) => "[G3 " + reason + "] " + x)));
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
	assert.equal(output[0], vtt(["[G3 X] Hello"]));
});
for (const ext of ["plugin", "srmodule", "stoverride"])
	test("G3 " + ext + " 仅替换 HBO 的脚本和字幕超时，保持 Disney+ 等规则", () => {
		const stem = "AC-Universal-TV-RC2-Google";
		const prev = fs.readFileSync("ac/rc2-tv/" + stem + "." + ext, "utf8");
		const next = fs.readFileSync("ac/rc2-g3/" + stem + "-G3." + ext, "utf8");
		const client = ext === "plugin" ? "loon" : "compat";
		const urls = next.match(/https:\/\/raw\.githubusercontent\.com\/c0n2\/Universal\/[a-f0-9]{40}\/ac\/rc2-g3\/HBO\.Google\.(?:loon|compat)\.js/g);
		assert.equal(urls.length, ext === "stoverride" ? 1 : 2);
		assert.equal(new Set(urls).size, 1);
		assert.ok(urls[0].endsWith("." + client + ".js"));
		const reverted = next
			.replaceAll(
				urls[0],
				"https://raw.githubusercontent.com/c0n2/Universal/5331c6359bece667671fb2d928f6e60faf044da9/ac/rc2-tv/HBO.Google." + client + ".js",
			)
			.replace("TV RC2-Google G3", "TV RC2-Google")
			.replaceAll("AC-HBO-RC2-G3", "AC-HBO-RC2-Google")
			.replace("timeout=8", "timeout=4")
			.replace("timeout: 8", "timeout: 4");
		assert.equal(reverted, prev);
		if (ext === "stoverride") {
			const conf = JSON.parse(execFileSync("python3", ["-c", "import json,yaml,sys;print(json.dumps(yaml.safe_load(sys.stdin)))"], { input: next }));
			assert.deepEqual(
				conf.http.script.filter((item) => item.name === "AC-HBO-RC2-G3").map((item) => item.timeout),
				[4, 8],
			);
		} else assert.match(next, /AC-HBO-RC2-G3-VTT.*timeout=8/);
	});

test("G2 同一会话的第二段静默暂停，换集则重新请求", () => {
	const p = player("ac/rc2-g2/HBO.Google.compat.js", (_, cb) => cb(null, { status: 429 }));
	p.start();
	assert.match(p.run("en0.vtt", vtt(sample)), /G2 H429/);
	assert.equal(p.run("en1.vtt", vtt(sample)), vtt(sample));
	assert.equal(p.requests.length, 1);
	p.run("other.m3u8", master);
	p.run("en.m3u8?token=private", list("en"));
	assert.match(p.run("en1.vtt", vtt(sample)), /G2 H429/);
	assert.equal(p.requests.length, 2);
});
for (const script of [loon, compat]) {
	test(script + " 429 停止整段后续请求，跨集冷却，等待结束只由新分片触发", () => {
		const p = player(script, (req, cb) =>
			p.requests.length === 1 ? cb("error", { statusCode: 429, headers: { "rEtRy-aFtEr": "600" } }) : replyFor(req, cb),
		);
		p.start();
		assert.match(p.run("en0.vtt", vtt(Array(65).fill("Hello"))), /G3 H429/);
		p.run("other.m3u8", master);
		p.run("en.m3u8?token=private", list("en"));
		p.advance(599999);
		assert.match(p.run("en1.vtt", vtt(sample)), /G3 PAUSE/);
		p.advance(1);
		assert.equal(p.requests.length, 1);
		assert.equal(p.timers.size, 0);
		assert.equal(p.run("en0.vtt", vtt(["Hello"])), vtt(["Hello\r\n你好"]));
		assert.equal(p.requests.length, 2);
	});
	test(script + " 遵守 HTTP 日期且缺少等待时间时递增冷却", () => {
		const p = player(script, (r, cb) =>
			cb(null, { status: "HTTP/2 429", headers: { "Retry-After": p.requests.length === 1 ? new Date(400000).toUTCString() : "invalid" } }),
		);
		p.start();
		for (const ms of [300000, 240000, 480000, 960000, 1800000, 1800000]) {
			assert.match(p.run("en0.vtt", vtt(sample)), /G3 H429/);
			p.advance(ms - 1);
			assert.match(p.run("en1.vtt", vtt(sample)), /G3 PAUSE/);
			p.advance(1);
		}
		assert.equal(p.requests.length, 6);
	});
	test(script + " 官方字幕不受 Google 暂停影响，延续旧版未到期的限流保护", () => {
		const p = player(script, replyFor);
		p.start();
		p.db.set("AC.TV13G2.googlePause", JSON.stringify({ until: 220000, reason: "H429", session: "old" }));
		assert.match(p.run("en0.vtt", vtt(sample)), /G3 PAUSE/);
		assert.equal(p.requests.length, 0);
		p.start(chinese);
		assert.equal(p.run("en0.vtt", vtt(["Hello"])), vtt(["Hello\r\n官方中文"]));
		assert.ok(p.requests.every((r) => r.url.startsWith(host)));
	});
	test(script + " 重复预读与回看复用同一分片的翻译，字幕变化和过期后重取", () => {
		let respond;
		const p = player(script, (req, cb) => {
			respond = () => replyFor(req, cb);
		});
		p.start();
		const run = () => p.run("en0.vtt", vtt(["Hello"]), true);
		const a = run(),
			b = run();
		assert.equal(p.requests.length, 1);
		respond();
		p.tick();
		for (const out of [a, b, run()]) assert.deepEqual(out, [vtt(["Hello\r\n你好"])]);
		assert.equal(p.requests.length, 1);
		p.advance(2000);
		const changed = p.run("en0.vtt", vtt(["Hello again"]), true);
		respond();
		assert.deepEqual(changed, [vtt(["Hello again\r\n你好 again"])]);
		p.advance(1800001);
		const stale = p.run("en0.vtt", vtt(["Hello again"]), true);
		respond();
		assert.deepEqual(stale, changed);
		assert.equal(p.requests.length, 3);
	});
	test(script + " 多批次依序间隔发出，重复回调不会串行，成功批次在 429 后仍保留", () => {
		const p = player(script, (r, cb) => {
			if (p.requests.length === 3) cb(null, { status: 429 });
			else replyFor(r, cb);
			cb("timeout");
		});
		p.start();
		const o = p.run("en0.vtt", vtt(Array(95).fill("Hello")), true);
		assert.equal(p.requests.length, 1);
		assert.ok(Math.min(...p.timers.values()) >= 500);
		p.tick();
		p.tick();
		assert.equal(p.requests.length, 3);
		assert.deepEqual(o, [vtt([...Array(60).fill("Hello\r\n你好"), ...Array(35).fill("[G3 H429] Hello")])]);
		assert.equal(p.timers.size, 0);
	});
	test(script + " 预读等待中的独立分片遇到 429 不再请求", () => {
		let reply;
		const p = player(script, (_, cb) => {
			reply = cb;
		});
		p.start();
		const a = p.run("en0.vtt", vtt(sample), true),
			b = p.run("en1.vtt", vtt(sample), true);
		reply(null, { status: 429 });
		p.tick();
		assert.match(a[0], /G3 H429/);
		assert.match(b[0], /G3 PAUSE/);
		assert.equal(p.requests.length, 1);
	});
}
test("八批次完整译文保持顺序，超限仅留下原文与提示", () => {
	const p = player(compat, replyFor);
	p.start();
	const input = Array.from({ length: 241 }, (_, i) => "Hello " + i);
	const out = p.run("en0.vtt", vtt(input), true);
	while (p.timers.size) p.tick();
	assert.equal(p.requests.length, 8);
	assert.deepEqual(out, [vtt(input.map((x, i) => (i === 240 ? "[G3 LIMIT] " + x : x + "\r\n你好 " + i)))]);
});
test("六秒后回包并不足以开始新一批，先显示已有译文", () => {
	const p = player(compat, (req, cb) => {
		p.advance(6000);
		replyFor(req, cb);
	});
	p.start();
	const out = p.run("en0.vtt", vtt(Array(31).fill("Hello")));
	assert.equal(p.requests.length, 1);
	assert.equal(out, vtt([...Array(30).fill("Hello\r\n你好"), "[G3 WAIT] Hello"]));
});
test("超时后不重复提交，不暴露原始播放凭据与英文到翻译缓存", () => {
	let reply;
	const p = player(compat, (r, cb) => {
		reply = () => replyFor(r, cb);
	});
	p.start();
	const out = p.run("en0.vtt", vtt(["Hello"]), true);
	p.tick();
	reply();
	assert.deepEqual(out, [vtt(["[G3 WAIT] Hello"])]);
	p.advance(1000);
	const other = p.run("en0.vtt", vtt(["Hello"]), true);
	reply();
	assert.deepEqual(other, [vtt(["Hello\r\n你好"])]);
	const values = [...p.db].filter(([k]) => k.includes("translated."));
	assert.equal(values.length, 1);
	assert.doesNotMatch(JSON.stringify(values), /Hello|secret|token|private|\.hbo/);
});
test("新会话开始后旧请求返回 429 仍保留全局等待期限", () => {
	let reply;
	const p = player(compat, (r, cb) => {
		reply = cb;
	});
	p.start();
	const stale = p.run("en0.vtt", vtt(["Hello"]), true);
	p.run("other.m3u8", master);
	p.run("en.m3u8?token=private", list("en"));
	reply(null, { status: 429, headers: { "Retry-After": "2" } });
	assert.match(stale[0], /G3 X/);
	p.advance(119999);
	assert.match(p.run("en1.vtt", vtt(["Hello"])), /G3 PAUSE/);
	assert.equal(p.requests.length, 1);
});
test("一小时的服务端等待时间不被本地上限截短，成功后从两分钟起步", () => {
	const p = player(compat, (r, cb) =>
		p.requests.length === 2 ? replyFor(r, cb) : cb(null, { status: 429, headers: p.requests.length === 1 ? { "Retry-After": "3600" } : {} }),
	);
	p.start();
	const hello = vtt(["Hello"]);
	assert.match(p.run("en0.vtt", hello), /G3 H429/);
	p.advance(3599999);
	assert.match(p.run("en1.vtt", hello), /G3 PAUSE/);
	p.advance(1);
	assert.match(p.run("en1.vtt", hello), /你好/);
	p.advance(1000);
	assert.match(p.run("en0.vtt", hello), /G3 H429/);
	p.advance(120000);
	assert.match(p.run("en0.vtt", hello), /G3 H429/);
	assert.equal(p.requests.length, 4);
});
