// 在播放器已经下载的两种官方字幕之间配对，保留原始时间、样式及换行。
// Pair downloaded official tracks while preserving timestamps, settings and line endings.
(function () {
	const text = $response.body;
	if (typeof text !== "string" || !/^\s*WEBVTT\b/.test(text) || text.length > 300000) return $done({});
	const key = "AC.TV10.",
		url = $request.url,
		now = Date.now(),
		slots = 12;
	const read = (k) => JSON.parse($persistentStore.read(key + k) || "{}");
	const ms = (s) =>
		Math.round(
			s
				.replace(",", ".")
				.split(":")
				.reduce((v, x) => 60 * v + Number(x), 0) * 1000,
		);
	const body = text.split(/((?:\r\n|\n)[ \t]*(?:\r\n|\n)(?:\r\n|\n)*)/);
	const newline = text.includes("\r\n") ? "\r\n" : "\n";
	const timing = /^((?:\d+:)?\d{2}:\d{2}[.,]\d{3})[ \t]+-->[ \t]+((?:\d+:)?\d{2}:\d{2}[.,]\d{3})[^\r\n]*\r?\n/m;
	const lines = [];
	for (let i = 2; i < body.length; i += 2) {
		const block = body[i];
		if (/^(?:NOTE|STYLE|REGION)(?:\s|$)/.test(block)) continue;
		const m = timing.exec(block);
		if (!m) continue;
		const pos = m.index + m[0].length,
			value = block.slice(pos).trimEnd();
		const start = ms(m[1]),
			end = ms(m[2]);
		if (value && end > start) lines.push({ i, pos, value, start, end });
	}
	if (!lines.length) return $done({});
	/**
	 * 仅作本地索引，避免保存含签名的播放地址。
	 * Index locally without storing signed playback URLs.
	 * @param {string} s 原始字符串 / Source string
	 * @returns {string} 本地索引 / Local key
	 */
	function id(s) {
		let a = 2166136261,
			b = 5381;
		for (let i = 0; i < s.length; i++) {
			const c = s.charCodeAt(i);
			a = Math.imul(a ^ c, 16777619);
			b = Math.imul(b, 33) ^ c;
		}
		return (a >>> 0).toString(36) + "." + (b >>> 0).toString(36);
	}
	/**
	 * 回退匹配只忽略常见的签名字段，保留语言和分片参数。
	 * Ignore only common signature fields, preserving language and segment identity.
	 * @param {string} url 请求地址 / Request URL
	 * @returns {string} 备用索引 / Fallback key
	 */
	function unsigned(url) {
		const i = url.indexOf("?");
		if (i < 0) return id(url);
		const query = url
			.slice(i + 1)
			.split("&")
			.filter((x) => !/^(?:token|signature|expires|key-pair-id|policy|hdnea|hdnts|__token__)=/i.test(x));
		return id(url.slice(0, i) + (query.length ? "?" + query.join("&") : ""));
	}
	let prefix = "--",
		lang = "";
	function send(code, cues = []) {
		let j = 0;
		for (const line of lines) {
			const { i, pos, value, start, end } = line;
			while (j < cues.length && cues[j].end <= start) j++;
			let best = null,
				score = 0;
			for (let k = j; k < cues.length && cues[k].start < end; k++) {
				const c = cues[k],
					overlap = Math.min(c.end, end) - Math.max(c.start, start);
				if (overlap > score && overlap >= 0.35 * Math.min(end - start, c.end - c.start)) {
					score = overlap;
					best = c.value;
				}
			}
			const payload = !best ? value : lang === "E" ? value + newline + best : best + newline + value;
			body[i] = body[i].slice(0, pos) + "[AC10 " + prefix + (best ? "C" : code) + "] " + payload + body[i].slice(pos + value.length);
		}
		$done({ body: body.join("") });
	}
	try {
		const { session } = read("master");
		if (!session) return send("M");
		const lists = { E: read("E"), Z: read("Z") };
		const full = id(url),
			path = unsigned(url);
		const exact = [],
			fallback = [];
		for (const kind of ["E", "Z"]) {
			const list = lists[kind];
			if (list.session !== session) continue;
			list.files.forEach((f, i) => {
				if (f.full === full) exact.push([kind, i]);
				if (f.path === path) fallback.push([kind, i]);
			});
		}
		const hits = exact.length ? exact : fallback;
		if (hits.length !== 1) return send("P");
		const [kind, index] = hits[0];
		lang = kind;
		const peer = lang === "E" ? "Z" : "E",
			own = lists[lang],
			other = lists[peer],
			file = own.files[index];
		prefix = lang + (own.files.length === 1 ? "1" : "+");
		// 将本地时间换算成 90 kHz 媒体时钟，比较时处理 33 位回绕。
		// Convert local times to the 90 kHz media clock and handle 33-bit wrap when comparing.
		const map = body[0].match(/^X-TIMESTAMP-MAP\s*=([^\r\n]+)/im);
		let offset = 0;
		if (map) {
			const ticks = map[1].match(/\bMPEGTS:\s*(\d+)\s*(?:,|$)/i);
			const local = map[1].match(/\bLOCAL:\s*((?:\d+:)?\d{2}:\d{2}\.\d{3})\s*(?:,|$)/i);
			if (!ticks || !local || Number(ticks[1]) >= 2 ** 33) return send("T");
			offset = Number(ticks[1]) / 90 - ms(local[1]);
		}
		const slot = lang + "." + (index % slots);
		const cues = lines.map((c) => [c.start, c.end, c.value.replace(/\r?\n/g, " ")]);
		const value = JSON.stringify({ list: own.list, index, at: now, mapped: !!map, offset, cues });
		if ($persistentStore.write(value, key + slot) === false || $persistentStore.read(key + slot) !== value) return send("F");
		if (other.session !== session || !other.files.length) return send("S");
		if (!own.groups.some((g) => other.groups.includes(g))) return send("G");
		const candidates = [];
		const checked = new Set();
		let miss = "W";
		for (let i = 0; i < other.files.length; i++) {
			const f = other.files[i];
			if (file.start >= f.end || file.end <= f.start) continue;
			if (file.period !== f.period) {
				miss = "T";
				continue;
			}
			const n = i % slots;
			if (checked.has(n)) continue;
			checked.add(n);
			const saved = read(peer + "." + n);
			if (saved.list !== other.list || now < saved.at || now - saved.at >= 180000) continue;
			const target = other.files[saved.index];
			if (!target || target.period !== file.period || file.start >= target.end || file.end <= target.start) continue;
			if (saved.mapped !== !!map) {
				miss = "T";
				continue;
			}
			miss = "N";
			const wrap = 2 ** 33 / 90;
			const diff = saved.offset - offset;
			const delta = diff - Math.round(diff / wrap) * wrap;
			for (const [start, end, value] of saved.cues) candidates.push({ start: start + delta, end: end + delta, value });
		}
		return send(
			miss,
			candidates.sort((a, b) => a.start - b.start),
		);
	} catch {
		return send("E");
	}
})();
