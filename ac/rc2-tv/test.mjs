import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";

const dir = "ac/rc2-tv/";
const host = "https://edge.e.hbo/demo/";
const english = '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="g",NAME="English CC",LANGUAGE="en-001",URI="en.m3u8?token=en-private"';
const chinese = '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="g",NAME="Chinese (Simplified)",LANGUAGE="zh-Hans",URI="zh.m3u8?token=zh-private"';
const master = (zh = chinese) => ["#EXTM3U", english, zh, '#EXT-X-STREAM-INF:BANDWIDTH=200,SUBTITLES="g"', "video.m3u8"].join("\n");
const playlist = (l) =>
	"#EXTM3U\n#EXT-X-TARGETDURATION:10\n" + Array.from({ length: 200 }, (_, i) => "#EXTINF:10,\n" + l + i + ".vtt\n").join("") + "#EXT-X-ENDLIST\n";
const cue = (line, i = 0) =>
	"WEBVTT\r\nX-TIMESTAMP-MAP=LOCAL:00:00:00.000,MPEGTS:" +
	i * 900000 +
	"\r\n\r\n3\r\n00:00:01.000 --> 00:00:04.000 align:start\r\n" +
	line +
	"\r\n\r\n";
const replyJSON = JSON.stringify([[["你好[001]早上好", "Hello [001] Good morning"]]]);
const coerce = (s) => new RegExp(s);
function rules(file) {
	const raw = fs.readFileSync(file, "utf8");
	if (file.endsWith(".stoverride")) {
		const yaml = JSON.parse(execFileSync("python3", ["-c", "import yaml,json,sys;print(json.dumps(yaml.safe_load(sys.stdin)))"], { input: raw }));
		return yaml.http.script.map((r) => ({
			type: "http-" + r.type,
			match: coerce(r.match),
			url: yaml["script-providers"][r.name].url,
			body: r["require-body"],
		}));
	}
	const result = [];
	for (const line of raw.split("\n")) {
		const m = line.match(/^(http-request|http-response) (\S+) /) ?? line.match(/type=(http-request|http-response),\s*pattern=(.+?),\s*[a-z-]+=/);
		if (!m || !line.includes("script-path=")) continue;
		result.push({ type: m[1], match: coerce(m[2]), url: line.match(/script-path=([^, ]+)/)[1], body: line.includes("requires-body=1") });
	}
	return result;
}
const matches = (rules, url) => rules.filter((r) => r.type === "http-response" && r.match.test(url));
function player(route) {
	const requests = [],
		responses = new Map(),
		db = new Map();
	let now = Date.now();
	function run(path, body) {
		const url = host + path;
		const selected = matches(route, url);
		assert.equal(selected.length, 1, url);
		const script = "ac/" + selected[0].url.split("/ac/")[1];
		const out = [];
		vm.runInNewContext(
			fs.readFileSync(script, "utf8"),
			{
				$request: { url, headers: { Cookie: "usercookie", Authorization: "userkey", "User-Agent": "AppleCoreMedia" } },
				$response: { body },
				Date: { now: () => now },
				$persistentStore: {
					read: (k) => db.get(k),
					write: (v, k) => {
						db.set(k, v);
						return true;
					},
				},
				$httpClient: {
					get: (r, cb) => {
						requests.push(r);
						const item = responses.get(r.url.startsWith("https://translate.googleapis.com/") ? "google" : r.url);
						if (!item) return cb("timeout", null, "");
						cb(null, { status: 200 }, item);
					},
				},
				$done: (r) => out.push(r),
			},
			{ timeout: 2000 },
		);
		assert.equal(out.length, 1);
		if (path.includes(".m3u8")) assert.deepEqual(Object.keys(out[0]), []);
		return out[0].body ?? body;
	}
	return { run, responses, requests, advance: (ms) => (now += ms) };
}
for (const ext of ["plugin", "srmodule", "stoverride"]) {
	for (const google of [false, true]) {
		const label = "AC-Universal-TV-RC2" + (google ? "-Google" : "") + "." + ext;
		const routes = rules(dir + label);
		const loon = ext === "plugin";
		test(label + " 仅一套 HBO 规则，保留 Disney+ 双路径和其他平台", () => {
			assert.ok(routes.length > 110);
			for (const cdn of [
				"edge.e.hbo",
				"cf.prod.media.max.com",
				"akm.prd.media.h264.io",
				"manifests.api.hbo.com",
				"manifests.v2.api.hbo.com",
				"cdn.hbomaxcdn.com",
			]) {
				for (const path of [
					"hls.m3u8",
					"demo/hls.m3u8",
					"demo/hlsMedia.m3u8?subtype=Official",
					"videos/test.vtt?subtype=Translate",
					"en.webvtt",
					"test.vtt",
				]) {
					const set = matches(routes, "https://" + cdn + "/" + path);
					assert.equal(set.length, 1, cdn + "/" + path);
					assert.match(set[0].url, /\/ac\/(tv12-clean|rc2-tv)\/HBO/);
					assert.equal(set[0].body, true);
					assert.equal(set[0].url.includes("Google"), google);
				}
				for (const ext of [".ts", ".m4s", ".mp4", ".key", ".aac"]) assert.equal(matches(routes, "https://" + cdn + "/clip" + ext).length, 0);
			}
			for (const codec of ["unenc", "una-cbcs", "una-ctr", "ctr", "cbcs"]) {
				const link = "https://v.media.dssott.com/ps01/disney/12345678-1234-abcd-abcd-123456789012/" + codec + "-all-test.m3u8";
				const hit = matches(routes, link);
				assert.equal(hit.length, 1);
				assert.ok(hit[0].url.endsWith("v1.7.5/Manifest.response.bundle.js"));
				assert.equal(routes.filter((r) => r.type === "http-request" && r.match.test(link)).length, loon ? 1 : 0);
			}
			assert.ok(routes.some((r) => r.url.endsWith("v1.8.4/Translate.response.bundle.js")));
		});
		test(label + " 独立签名、开播、快进与回退只取官方中文字幕", () => {
			const p = player(routes);
			for (const [l, t] of [
				["en", "en-private"],
				["zh", "zh-private"],
			])
				p.responses.set(host + l + ".m3u8?token=" + t, playlist(l));
			p.run("master.m3u8", master());
			p.run("en.m3u8?token=en-private", playlist("en"));
			for (const i of [0, 180, 6]) {
				p.advance(220000);
				p.responses.set(host + "zh" + i + ".vtt", cue("你好", i));
				assert.equal(p.run("en" + i + ".vtt", cue("Hello", i)), cue("Hello\r\n你好", i));
			}
			assert.equal(p.requests.length, 5);
			for (const r of p.requests) {
				assert.ok(r.url.startsWith(host));
				assert.ok(loon ? r.timeout >= 1500 : r.timeout === 2);
				assert.doesNotMatch(JSON.stringify(r), /userkey|usercookie/);
			}
		});
		test(label + " 单轨仅在 Google 版翻译，保留换行、时间和设置", () => {
			const p = player(routes);
			p.run("master.m3u8", master(""));
			p.run("en.m3u8?token=en-private", playlist("en"));
			p.responses.set("google", replyJSON);
			const input = cue("<i>Hello</i>") + "00:00:05.000 --> 00:00:06.000\r\nGood morning\r\n\r\n";
			const expected = google ? input.replace("</i>", "</i>\r\n你好").replace("Good morning", "Good morning\r\n早上好") : input;
			assert.equal(p.run("en0.vtt", input), expected);
			assert.equal(p.requests.length, google ? 1 : 0);
			if (google) {
				const r = p.requests[0];
				assert.equal(new URL(r.url).searchParams.get("q"), "Hello [001] Good morning");
				assert.equal(r.timeout, loon ? 2500 : 3);
				assert.doesNotMatch(JSON.stringify(r), /en-private|userkey|usercookie|hbo|WEBVTT|AppleCoreMedia/i);
			}
		});
		test(label + " 中文清单失败时不触发机器翻译", () => {
			const p = player(routes);
			p.run("master.m3u8", master());
			p.run("en.m3u8?token=en-private", playlist("en"));
			assert.equal(p.run("en0.vtt", cue("Hello")), cue("Hello"));
			assert.ok(p.requests.every((r) => r.url.startsWith(host)));
		});
		if (google)
			test(label + " 翻译超时、行数错位、非 JSON 时原文不变", () => {
				for (const reply of [null, "<html>", replyJSON]) {
					const p = player(routes);
					p.run("master.m3u8", master(""));
					p.run("en.m3u8?token=en-private", playlist("en"));
					p.responses.set("google", reply);
					assert.equal(p.run("en0.vtt", cue("Hello")), cue("Hello"));
					assert.equal(p.requests.length, 1);
				}
			});
	}
}
test("换行被吞或序号乱序时整段保留英文，分句响应正确对齐", () => {
	const route = rules(dir + "AC-Universal-TV-RC2-Google.plugin");
	const input = cue("One") + "00:00:05.000 --> 00:00:06.000\r\nTwo\r\n\r\n00:00:07.000 --> 00:00:08.000\r\nThree\r\n\r\n";
	for (const [pieces, ok] of [
		[["一二三"], false],
		[["一[002]二[001]三"], false],
		[["一", "[001]二 ", "[002]三"], true],
	]) {
		const p = player(route);
		p.run("master.m3u8", master(""));
		p.run("en.m3u8?token=en-private", playlist("en"));
		p.responses.set("google", JSON.stringify([pieces.map((s) => [s])]));
		const result = p.run("en0.vtt", input);
		assert.equal(result, ok ? input.replace("One", "One\r\n一").replace("Two", "Two\r\n二").replace("Three", "Three\r\n三") : input);
	}
});

test("所有 HBO 脚本都固定到对应的发布候选提交，标准 Loon 复用 TV12 Clean", () => {
	for (const ext of ["plugin", "srmodule", "stoverride"])
		for (const add of ["", "-Google"]) {
			const profile = rules(dir + "AC-Universal-TV-RC2" + add + "." + ext);
			const target = matches(profile, host + "demo.vtt")[0].url;
			const script =
				ext === "plugin" ? (add ? "rc2-tv/HBO.Google.loon.js" : "tv12-clean/HBO.response.js") : "rc2-tv/HBO" + (add ? ".Google" : "") + ".compat.js";
			assert.ok(target.endsWith("/ac/" + script));
			assert.match(target, /^https:\/\/raw\.githubusercontent\.com\/c0n2\/Universal\/[0-9a-f]{40}\/ac\//);
			assert.equal(matches(profile, host + "hls.m3u8")[0].url, target);
		}
});
