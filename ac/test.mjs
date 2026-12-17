import fs from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";
import test from "node:test";
async function run(device, host, client, enOnly, masterHost) {
	const logs = [],
		notifications = [];
	const base = "https://" + host + "/",
		store = {},
		requests = [];
	const master =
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
	const media = (l) => "#EXTM3U\n#EXT-X-TARGETDURATION:20\n#EXTINF:20,\n" + base + l + ".vtt\n#EXT-X-ENDLIST\n";
	const sub = (t) => "WEBVTT\n\n00:00:01.000 --> 00:00:03.000\n" + t + "\n\n";
	function exec(url, body, vtt = false) {
		return new Promise((resolve, reject) => {
			const lines = fs
				.readFileSync("ac/AC-Universal-RC1." + (client === "Loon" ? "plugin" : "srmodule"), "utf8")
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
			vm.runInNewContext(fs.readFileSync("ac/" + (vtt ? "Composite.Subtitles" : "Manifest") + ".response.bundle.js", "utf8"), ctx, { timeout: 2000 });
		});
	}
	const a = await exec("https://" + masterHost + "/master.m3u8?demo=1", master);
	if (enOnly) {
		assert.ok(a.includes("subtype=Translate"));
		assert.equal(notifications.length, 0);
		return;
	}
	assert.match(a, /en\.m3u8\?subtype=Official/);
	const b = await exec(base + "en.m3u8?subtype=Official", media("en"));
	assert.match(b, /en\.vtt\?subtype=Official/);
	const c = await exec(base + "en.vtt?subtype=Official", sub("Hello"), true);
	const plain = await exec(base + "plain.vtt?token=SECRET", sub("Hello"), true);
	assert.equal(plain, sub("Hello"));
	assert.equal(notifications.length, 0);
	assert.ok(!Object.keys(store).some((k) => k.startsWith("AC.HBO.R3")));
	assert.ok(!logs.join("").includes("SECRET"));
	assert.ok(requests.includes(base + "zh-Hans.vtt"), JSON.stringify(requests));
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
for (const ext of ["plugin", "srmodule"]) {
	const lines = fs.readFileSync("ac/AC-Universal-RC1." + ext, "utf8").split("\n");
	const patterns = lines
		.filter((l) => l.includes("script-path=") && (l.startsWith("http-response ") || l.includes("type=http-response")))
		.map((l) => [l, new RegExp(l.match(/(?:http-response |pattern=)([^ ,]+)/)[1])]);
	for (const kind of ["unenc", "una-cbcs", "cbcs", "ctr", "una-ctr"])
		test(ext + " Disney " + kind, () => {
			const url = "https://a.media.dssott.com/ps01/disney/abcdef12-1234-5678-9876-abcdef123456/" + kind + "-all-film.m3u8";
			const matches = patterns.filter(([, re]) => re.test(url));
			assert.equal(matches.length, 1);
			assert.ok(matches[0][0].includes("v1.7.5/Manifest.response.bundle.js"));
		});
	test(ext + " HBO translation route", () => {
		const matches = patterns.filter(([, re]) => re.test("https://edge.e.hbo/en.vtt?subtype=Translate&lang=EN"));
		assert.equal(matches.length, 1);
		assert.ok(matches[0][0].includes("/ac/Translate.response.bundle.js"));
		assert.ok(lines.some((l) => l.startsWith("hostname") && l.includes("*.e.hbo")));
	});
}
