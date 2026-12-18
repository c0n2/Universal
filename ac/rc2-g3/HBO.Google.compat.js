// 不改写清单。仅在两轨地址无法互相还原时，趁主清单仍在内存中读取官方字幕清单。
// Leave HLS intact. Read non-reconstructible subtitle playlists while the master is in memory.
(function () {
	const key = "AC.TV13G3.",
		url = $request.url,
		text = $response.body,
		now = Date.now(),
		slots = 12;
	if (typeof text !== "string" || !/^\s*(?:WEBVTT\b|#EXTM3U)/.test(text)) return $done({});
	if (/^\s*#EXTM3U/.test(text) && !/^#EXT-X-STREAM-INF:/m.test(text) && !/\.(?:web)?vtt(?:[?#]|\s|$)/im.test(text)) return $done({});
	const read = (k) => JSON.parse($persistentStore.read(key + k) || "{}");
	const write = (k, v) => $persistentStore.write(JSON.stringify(v), key + k) !== false;
	let ended = false,
		fail = () => finish();
	function finish(result = {}) {
		if (ended) return;
		ended = true;
		$done(result);
	}
	const allowed =
		/^https:\/\/(?:[a-z0-9.-]+\.e\.hbo|[a-z0-9.-]+\.pro?d\.media\.(?:max\.com|h264\.io)|manifests(?:\.v2)?\.api\.hbo\.com|[a-z0-9.-]+\.hbomaxcdn\.com)(?::443)?\//i;
	function resolve(base, uri) {
		const root = base.match(/^https:\/\/[^/]+/i)?.[0];
		if (!root || !uri || /[\\\s]/.test(uri)) return "";
		const full = /^https?:\/\//i.test(uri)
			? uri
			: uri.startsWith("//")
				? "https:" + uri
				: uri.startsWith("/")
					? root + uri
					: base.split("?")[0].replace(/[^/]*$/, "") + uri;
		if (!allowed.test(full)) return "";
		const part = full.match(/^(https:\/\/[^/]+)\/([^?#]*)(.*)$/i);
		const path = [];
		for (const token of part[2].split("/")) {
			if (token === "..") path.pop();
			else if (token !== ".") path.push(token);
		}
		return part[1] + "/" + path.join("/") + part[3];
	}
	function segment(line) {
		return !line.startsWith("#") && /\.(?:web)?vtt(?:[?#]|$)/i.test(line) && !/(?:^|\/)(?:blank|empty)\.(?:web)?vtt$/i.test(line.split("?")[0]);
	}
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
	const ms = (s) =>
		Math.round(
			s
				.replace(",", ".")
				.split(":")
				.reduce((v, x) => 60 * v + Number(x), 0) * 1000,
		);
	const timing = /^((?:\d+:)?\d{2}:\d{2}[.,]\d{3})[ \t]+-->[ \t]+((?:\d+:)?\d{2}:\d{2}[.,]\d{3})[^\r\n]*\r?\n/m;
	// 签名字段只建索引。普通选轨参数按原始顺序保留，不能从英文推断中文的签名。
	// Index signed fields without storing them. Preserve selectors in order, never guess another track's signature.
	function locationOf(abs) {
		const i = abs.indexOf("?");
		const entry = { full: id(abs), path: unsigned(abs), route: i < 0 ? abs : abs.slice(0, i) };
		if (i >= 0)
			entry.query = abs
				.slice(i + 1)
				.split("&")
				.map((field) => (/^(?:lang|language|track|index|segment|format|id)=[\w.-]{1,32}$/i.test(field) ? field : { ref: id(field) }));
		return entry;
	}
	/**
	 * 只在同源请求中复用完全匹配的查询字段，再校验清单中的完整地址指纹。
	 * Reuse matching query fields on the same origin only and verify the full playlist URL fingerprint.
	 * @param {object} ref 目标资源 / Target resource
	 * @param {string} source 当前请求 / Current request
	 * @returns {string} 已校验的地址或空字符串 / Verified URL or empty string
	 */
	function restore(ref, source) {
		let target = ref.route;
		if (ref.query) {
			const i = source.indexOf("?");
			const fields = i < 0 || source.split("/")[2] !== target.split("/")[2] ? [] : source.slice(i + 1).split("&");
			const parts = ref.query.map((entry) => (typeof entry === "string" ? entry : fields.find((x) => id(x) === entry.ref)));
			if (parts.includes(undefined)) return "";
			target += "?" + parts.join("&");
		}
		return id(target) === ref.full ? target : "";
	}
	/**
	 * 只接受清单内的 HTTPS 字幕资源，错误时保留原生响应。
	 * Request only listed HTTPS subtitle resources and fall back on failure.
	 * @param {object} ref 清单条目 / Playlist entry
	 * @param {string} type 资源类型 / Resource type
	 * @param {object} state 主清单状态 / Master state
	 * @param {Function} cb 接收错误码、正文与地址 / Receives error code, body and URL
	 * @param {string} [listed] 主清单内原始地址 / Original URL in the active master
	 * @returns {void} 异步交付 / Callback completion
	 */
	function request(ref, type, state, cb, listed) {
		const target = listed || restore(ref, url);
		if (now - state.at >= 14400000 || now < state.at) return cb("X");
		if (!target || id(target) !== ref.full) return cb("Q");
		const valid = type === "list" ? /\.m3u8$/i : /\.(?:web)?vtt$/i;
		if (!allowed.test(target) || !valid.test(target.split("?")[0]) || target === url || /[\\\s#]/.test(target)) return cb("U");
		const cooldown = read("cooldown");
		if (cooldown.session === state.session && now < cooldown.until) return cb("D");
		const lock = "lock." + type + "." + (parseInt(ref.full.split(".")[0], 36) % 32);
		const pending = read(lock);
		if (pending.session === state.session && pending.full === ref.full && now < pending.until) return cb("D");
		if (!write(lock, { session: state.session, full: ref.full, until: now + 3000 })) return cb("F");
		const headers = { "X-AC-Subrequest": "1" };
		for (const [k, v] of Object.entries($request.headers || {})) if (/^(user-agent|accept|accept-language)$/i.test(k)) headers[k] = v;
		let complete = false,
			timer;
		function reply(err, res, data) {
			if (complete || ended) return;
			complete = true;
			if (timer && typeof clearTimeout === "function") clearTimeout(timer);
			try {
				if (read("master").session !== state.session) return cb("X");
				if (read(lock).full === ref.full) write(lock, {});
				const status = parseInt(String(res?.status ?? res?.statusCode ?? "").replace(/^HTTP\/\S+\s+/i, ""), 10);
				const error =
					status >= 300 && status <= 599
						? "H" + status
						: err
							? /timeout|timed? ?out|超时|-1001/i.test(String(err))
								? "WAIT"
								: "NET"
							: status !== 200 || typeof data !== "string"
								? "R"
								: "";
				if (error && !listed) write("cooldown", { session: state.session, until: Date.now() + 15000 });
				cb(error, data, target);
			} catch {
				fail();
			}
		}
		// Loon 的网络超时以毫秒计，与插件的脚本超时分开。
		// Loon uses milliseconds for client requests, separate from script deadlines.
		try {
			const budget = listed ? 1500 : 2000;
			if (typeof setTimeout === "function") timer = setTimeout(() => reply("timeout"), budget + 200);
			$httpClient.get({ url: target, headers, timeout: Math.ceil(budget / 1000), "auto-redirect": false, "auto-cookie": false }, reply);
		} catch {
			reply("network");
		}
	}
	function observeMaster(original, state) {
		const lines = original.split(/\r?\n/).map((x) => x.trim());
		let hasChinese = false;
		const tracks = [],
			addresses = new Map();
		for (const line of lines) {
			if (!/^#EXT-X-MEDIA:/i.test(line)) continue;
			const a = {};
			const attrs = /([A-Z0-9-]+)\s*=\s*(?:"([^"]*)"|([^,\r\n]*))/gi;
			let m;
			while ((m = attrs.exec(line))) a[m[1].toUpperCase()] = (m[2] ?? m[3]).trim();
			// 排除强制片段和地址中的误匹配。即使完整中文轨暂时不能读取，也保留其优先级。
			// Exclude forced snippets and URI false positives. Keep unavailable full Chinese tracks authoritative.
			if (a.TYPE==="SUBTITLES" && a.FORCED!=="YES" &&
				(/^(?:zh|cmn|chi|zho)(?:[-_ ]|$)/i.test(a.LANGUAGE||"")||/Chinese|中文|简体|繁體/i.test(a.NAME||"")))hasChinese=true;
			if (a.TYPE !== "SUBTITLES" || !a.URI || !a["GROUP-ID"]) continue;
			const abs = resolve(url, a.URI).split("#")[0];
			if (!abs) continue;
			addresses.set(id(abs), abs);
			const lang = a.LANGUAGE || "",
				name = a.NAME || "";
			const en = /^(?:en|eng)(?:[-_ ]|$)/i.test(lang) || /^(?:english\b|英文|英语|英語)/i.test(name);
			const zh = /^(?:zh|cmn|zho|chi)(?:[-_ ]|$)/i.test(lang) || /^(?:chinese|简体中文|繁體中文|中文)/i.test(name);
			const traditional = /hant|zh[-_](?:tw|hk|mo)|traditional|繁[體体]/i.test(lang + " " + name);
			const simplified = /hans|zh[-_](?:cn|sg)|simplified|简体|簡體/i.test(lang + " " + name);
			const kind = a.FORCED === "YES" || en === zh ? "-" : en ? "E" : traditional ? "-" : simplified ? "Z" : "U";
			tracks.push({
				kind,
				traditional: zh && traditional && a.FORCED !== "YES",
				group: id(a["GROUP-ID"]),
				...locationOf(abs),
				cc: /(?:\bCC\b|transcribes-spoken-dialog)/i.test(name + " " + a.CHARACTERISTICS),
			});
		}
		for (const t of tracks) if (t.kind === "U") t.kind = tracks.some((x) => x.group === t.group && x.kind === "Z") ? "-" : "Z";
		const signature = id(String(hasChinese) + url + "\n" + JSON.stringify(tracks));
		const reuse = state.signature === signature && now - state.at < 14400000 && now >= state.at;
		const active = reuse ? state : { tracks, hasChinese, signature, session: signature + "." + now, at: now };
		if (!reuse && !write("master", active)) return finish();
		// 每个方向最多预读一份清单。其余情况等播放器选轨再取，不下载影音或提前取整集台词。
		// At most one playlist per direction. Defer ordinary pairs until selection. Never preload audio, video or all cues.
		const planned = new Map();
		for (const kind of ["Z", "E"]) {
			const peer = kind === "Z" ? "E" : "Z";
			const current = read(kind);
			for (const t of tracks.filter((x) => x.kind === kind).sort((a, b) => Number(b.cc) - Number(a.cc))) {
				const listed = addresses.get(t.full);
				if (!listed || !t.query || !t.query.some((x) => typeof x !== "string") || !allowed.test(listed) || !/\.m3u8$/i.test(listed.split("?")[0]))
					continue;
				const opposite = tracks.filter((x) => x.kind === peer && x.group === t.group && x.full !== t.full);
				if (!opposite.some((o) => !restore(t, addresses.get(o.full)))) continue;
				if (current.session === active.session && current.track === t.full) break;
				if (tracks.some((x) => x.full === t.full && x.kind !== kind)) continue;
				planned.set(t.full, { t, listed, previous: current.list });
				break;
			}
		}
		let remaining = planned.size;
		if (!remaining) return finish();
		for (const { t, listed, previous } of planned.values()) {
			request(
				t,
				"list",
				active,
				(error, data, target) => {
					try {
						if (read("master").session !== active.session || read(t.kind).list !== previous) return;
						const media = error
							? null
							: playlist(
									data,
									target,
									active,
									t,
									tracks.filter((x) => x.kind === t.kind && x.full === t.full),
								);
						if (!media || !write(t.kind, media))
							write("pre." + t.kind, { session: active.session, full: t.full, code: error || (media ? "F" : "R") });
					} finally {
						if (--remaining === 0) finish();
					}
				},
				listed,
			);
		}
	}
	function playlist(original, url, state, track, matches) {
		if (
			typeof original !== "string" ||
			!/^\s*#EXTM3U/.test(original) ||
			/^#EXT-X-STREAM-INF:/m.test(original) ||
			/^#EXT-X-BYTERANGE:/m.test(original)
		)
			return null;
		const lines = original.split(/\r?\n/).map((x) => x.trim());
		const files = [];
		let start = 0,
			duration = 0,
			period = Number(original.match(/^#EXT-X-DISCONTINUITY-SEQUENCE:\s*(\d+)/m)?.[1] || 0);
		// 空片段也占时间，不同语言的分片序号不能当成公共时钟。
		// Count empty segments too. Sequence numbers are not a clock shared by renditions.
		for (const line of lines) {
			if (line.startsWith("#EXTINF:")) duration = Math.round(1000 * parseFloat(line.slice(8)));
			else if (line === "#EXT-X-DISCONTINUITY") period++;
			else if (line && !line.startsWith("#")) {
				if (!Number.isFinite(duration) || duration <= 0) return null;
				const abs = segment(line) ? resolve(url, line).split("#")[0] : "";
				if (abs) files.push({ ...locationOf(abs), start, end: start + duration, period });
				start += duration;
				duration = 0;
			}
		}

		if (!files.length) return null;
		// 共享目录只保存一次，限制长清单在电视上的存储开销。
		// Store the common directory once to keep large playlists compact on TV.
		let directory = files[0].route.split("?")[0].replace(/[^/]*$/, "");
		if (files.every((f) => f.route.startsWith(directory))) {
			for (const file of files) file.route = file.route.slice(directory.length);
		} else directory = "";
		return {
			directory,
			track: track.full,
			session: state.session,
			groups: matches.map((t) => t.group),
			list: id(state.session + track.full + id(original)),
			files,
		};
	}
	function observeMedia(state, concurrent) {
		const full = id(url),
			path = unsigned(url);
		let matches = state.tracks.filter((t) => t.full === full);
		if (!matches.length) matches = state.tracks.filter((t) => t.path === path);
		const track = matches[0];
		if (!track || track.kind === "-" || !matches.every((t) => t.full === track.full && t.kind === track.kind)) return finish();
		const own = playlist(text, url, state, track, matches);
		if (!own || !write(track.kind, own) || concurrent) return finish();
		const peer = track.kind === "E" ? "Z" : "E",
			prev = read(peer);
		if (prev.session === state.session && prev.groups.some((g) => own.groups.includes(g))) return finish();
		const choices = state.tracks.filter((t) => t.kind === peer && own.groups.includes(t.group));
		const choice = choices.find((t) => peer === "E" && t.cc) || choices[0];
		if (!choice || choice.full === track.full) return finish();
		const pre = read("pre." + peer);
		if (pre.session === state.session && pre.full === choice.full && !restore(choice, url)) {
			write("error." + track.kind, { list: own.list, code: pre.code });
			return finish();
		}
		return request(choice, "list", state, (error, data, target) => {
			if (read("master").session !== state.session || read(track.kind).list !== own.list || read(peer).list !== prev.list) return finish();
			const other = error
				? null
				: playlist(
						data,
						target,
						state,
						choice,
						choices.filter((t) => t.full === choice.full),
					);
			if (!other || !write(peer, other)) write("error." + track.kind, { list: own.list, code: error || "R" });
			finish();
		});
	}
	function parse(text) {
		if (typeof text !== "string" || !/^\s*WEBVTT\b/.test(text) || text.length > 300000 || text.includes("[AC12 ")) return null;
		const body = text.split(/((?:\r\n|\n)[ \t]*(?:\r\n|\n)(?:\r\n|\n)*)/);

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
		// 将本地时间换算成 90 kHz 媒体时钟，比较时处理 33 位回绕。
		// Convert local times to the 90 kHz media clock and handle 33-bit wrap when comparing.
		const map = body[0].match(/^X-TIMESTAMP-MAP\s*=([^\r\n]+)/im);
		let offset = 0;
		if (map) {
			const ticks = map[1].match(/\bMPEGTS:\s*(\d+)\s*(?:,|$)/i);
			const local = map[1].match(/\bLOCAL:\s*((?:\d+:)?\d{2}:\d{2}\.\d{3})\s*(?:,|$)/i);
			if (!ticks || !local || Number(ticks[1]) >= 2 ** 33) return { invalid: true, body, lines };
			offset = Number(ticks[1]) / 90 - ms(local[1]);
		}
		return { body, lines, mapped: !!map, offset };
	}
	function save(kind, list, index, parsed) {
		const cues = parsed.lines.map((c) => [c.start, c.end, c.value.replace(/\r?\n/g, " ")]);
		const entry = { list: list.list, index, at: Date.now(), mapped: parsed.mapped, offset: parsed.offset, cues };
		const slot = key + kind + "." + (index % slots),
			value = JSON.stringify(entry);
		return $persistentStore.write(value, slot) !== false && $persistentStore.read(slot) === value ? entry : null;
	}
	try {
		const state = read("master");
		// 部分环境可能再次处理脚本发出的请求。保留这些响应的原始内容。
		// Preserve raw companion responses if the runtime also intercepts script requests.
		const current = id(url);
		const pending = read("lock." + (/^\s*#EXTM3U/.test(text) ? "list" : "cue") + "." + (parseInt(current.split(".")[0], 36) % 32));
		const concurrent = pending.full === current && pending.session === state.session && pending.until > now;
		const internal = Object.entries($request.headers || {}).some(([k, v]) => k.toLowerCase() === "x-ac-subrequest" && v === "1");
		if (internal) return finish();
		if (/^\s*#EXTM3U/.test(text)) {
			if (/^#EXT-X-STREAM-INF:/m.test(text)) return observeMaster(text, state);
			if (state.tracks && /\.(?:web)?vtt(?:[?#]|\s|$)/im.test(text)) return observeMedia(state, concurrent);
			return finish();
		}
		const parsed = parse(text);
		if (!parsed || !parsed.lines.length) return finish();
		const { body, lines, offset, mapped } = parsed;
		const newline = text.includes("\r\n") ? "\r\n" : "\n";
		let prefix = "--",
			lang = "";
		function send(code, cues = []) {
			if (ended) return;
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
						best = c;
					}
				}
				const mark=!best && (prefix==="--" || (lang==="E" && ["ST","SG","S0","S","M","F","P","J","X"].includes(code)));
				const payload = !best ? (mark?"[G3 "+code+"] ":"")+value : lang === "E" ? value + newline + best.value : best.value + newline + value;
				body[i] = body[i].slice(0, pos) + payload + body[i].slice(pos + value.length);
			}
			finish({ body: body.join("") });
		}
		fail = () => send("J");
		if (parsed.invalid) return send("T");
		const { session } = state;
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
		// 仅在主清单明确不存在完整中文轨道时处理英文，官方轨超时不改用机器翻译。
		// Translate English only without a full Chinese track. An official track timeout never enables the translator.
		if (lang === "E" && !state.hasChinese && !state.tracks.some((t) => t.kind === "Z" || t.traditional) && other.session !== session) {
			if (
				concurrent ||
				now < state.at ||
				now - state.at >= 14400000 ||
				!allowed.test(url) ||
				!state.tracks.some((t) => t.kind === "E" && t.full === own.track)
			)
				return send("X");
			const endpoint = "https://translate.googleapis.com/translate_a/single?client=gtx&dt=t&sl=en&tl=zh-CN&q=";
			const groups = [],
				failed = new Map(),
				translations = new Map();
			// 每个批次独立校验。跳过不适合外发的台词，不影响同片段其他句子。
			// Validate each batch separately and exclude unsuitable lines without dropping the rest of the segment.
			for (const line of lines) {
				const plain = line.value
					.replace(/<[^>]*>/g, "")
					.replace(/\s+/g, " ")
					.trim();
				if (!plain || /https?:\/\/|[\[［【]\s*[0-9０-９]{3}\s*[\]］】]/i.test(plain)) {
					failed.set(line, "SKIP");
					continue;
				}
				let piece;
				try {
					piece = encodeURIComponent(plain);
				} catch {
					failed.set(line, "SKIP");
					continue;
				}
				if (piece.length > 3000) {
					failed.set(line, "LONG");
					continue;
				}
				let g = groups[groups.length - 1];
				if (!g || g.items.length >= 30 || g.q.length + piece.length + 15 > 3000) {
					if (groups.length >= 8) {
						failed.set(line, "LIMIT");
						continue;
					}
					g = { items: [], q: "" };
					groups.push(g);
				}
				if (g.items.length) g.q += encodeURIComponent(" [" + ("00" + g.items.length).slice(-3) + "] ");
				g.q += piece;
				g.items.push(line);
			}
			// 仅复用同一会话、同一字幕清单和相同内容的完整译文。覆盖固定数量的槽位。
			// Reuse complete translations only for identical segments within the session and playlist. Bound storage by slot count.
			const cacheKey = "translated." + (index % slots),
				fingerprint = id(own.list + "." + index + "." + id(text)),
				ticket = fingerprint + "." + now + "." + Math.random(),
				deadline = now + 6600;
			let next = 0,
				timer,
				wake,
				closed = false;
			function complete(reason) {
				if (closed || ended) return;
				closed = true;
				if (typeof clearTimeout === "function") {
					if (timer != null) clearTimeout(timer);
					if (wake != null) clearTimeout(wake);
				}
				try {
					if (read("master").session !== session || read("E").list !== own.list) return send("X");
					if (!reason && translations.size === lines.length) {
						try {
							const values = lines.map((line) => translations.get(line));
							if (JSON.stringify(values).length <= 32000) write(cacheKey, { fingerprint, values, at: Date.now() });
						} catch {}
					}
					for (const line of lines) {
						const { i, pos, value } = line,
							translated = translations.get(line);
						const payload = translated ? value + newline + translated : "[G3 " + (failed.get(line) || reason || "WAIT") + "] " + value;
						body[i] = body[i].slice(0, pos) + payload + body[i].slice(pos + value.length);
					}
					finish({ body: body.join("") });
				} catch {
					finish();
				}
			}
			/**
			 * 将中英文括号及全角数字还原为索引后，逐一验证顺序和数目。
			 * Normalize Chinese bracket and digit variants and verify all indices before pairing.
			 * @param {object} group 本批台词 / Current cues
			 * @param {string} data 翻译响应 / Translation response
			 * @returns {string} 失败短码或空字符串 / Error code or empty string
			 */
			function decode(group, data) {
				if (typeof data !== "string" || data.length > 100000) return "DATA";
				const rows = JSON.parse(data)?.[0];
				if (!Array.isArray(rows) || !rows.length || rows.some((r) => !Array.isArray(r) || typeof r[0] !== "string")) return "DATA";
				const parts = rows
					.map((r) => r[0])
					.join("")
					.split(/[\[［【]\s*([0-9０-９]{3})\s*[\]］】]/);
				if (parts.length !== 2 * group.items.length - 1) return "ALIGN";
				const result = [];
				for (let i = 0; i < group.items.length; i++) {
					if (i && Number(parts[2 * i - 1].replace(/[０-９]/g, (d) => String(d.charCodeAt(0) - 65296))) !== i) return "ALIGN";
					const zh = parts[2 * i].replace(/\s+/g, " ").trim();
					if (!zh || zh.length > 1024 || /[\u0000-\u001f]/.test(zh)) return "DATA";
					result.push(zh.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"));
				}
				group.items.forEach((line, i) => translations.set(line, result[i]));
				return "";
			}
			/**
			 * 跨集保留限流期限，其他错误不能覆盖仍生效的限流。
			 * Keep rate limits across episodes and never shorten them on unrelated errors.
			 * @param {string} error 请求错误码 / Request error code
			 * @param {object} headers 响应头 / Response headers
			 * @returns {void} 无返回值 / No result
			 */
			function pause(error, headers) {
				const at = Date.now(),
					prior = read("googlePause");
				if (prior.reason === "H429" && prior.until > at && error !== "H429") return;
				if (error !== "H429") {
					write("googlePause", { session, reason: error, until: at + 15000 });
					return;
				}
				const count = prior.reason === "H429" && prior.until > at - 3600000 ? Math.min(5, (prior.count || 1) + 1) : 1;
				const delay = Math.min(1800000, 120000 * 2 ** (count - 1));
				const header = Object.entries(headers || {}).find(([name]) => name.toLowerCase() === "retry-after");
				const value = String(header?.[1] ?? "").trim();
				let until = Math.max(prior.until || 0, at + delay);
				if (/^\d+$/.test(value)) until = Math.max(until, Math.min(Number.MAX_SAFE_INTEGER, at + Number(value) * 1000));
				else if (value && typeof Date.parse === "function") {
					const date = Date.parse(value);
					if (Number.isFinite(date)) until = Math.max(until, date);
				}
				write("googlePause", { reason: error, until, count });
			}
			// 每个响应串行翻译。跨分片通过短租约协调，持久化存储不提供原子锁。
			// Serialize batches. Coordinate overlapping segments via a short lease, since the store has no atomic locks.
			function schedule() {
				if (closed || ended) return;
				try {
					if (read("master").session !== session || read("E").list !== own.list) return complete("X");
					if (next >= groups.length) return complete("");
					const at = Date.now(),
						left = deadline - at;
					const cached = read(cacheKey);
					if (
						!next &&
						cached.fingerprint === fingerprint &&
						at >= cached.at &&
						at - cached.at < 1800000 &&
						Array.isArray(cached.values) &&
						cached.values.length === lines.length &&
						cached.values.every((v) => typeof v === "string" && v && !/[\r\n<>]/.test(v))
					) {
						lines.forEach((line, i) => translations.set(line, cached.values[i]));
						return complete("CACHE");
					}
					const cool = read("googlePause");
					const legacy = JSON.parse($persistentStore.read("AC.TV13G2.googlePause") || "{}");
					if ((cool.reason === "H429" && cool.until > at) || (legacy.reason === "H429" && legacy.until > at)) return complete("PAUSE");
					if (cool.session === session && cool.until > at) return complete(cool.reason);
					if (left < 1000) return complete("WAIT");
					const gate = read("googleGate");
					if (gate.until > at) {
						const delay = gate.ticket ? Math.min(250, gate.until - at) : gate.until - at;
						if (typeof setTimeout !== "function" || left < delay + 1000) return complete("WAIT");
						wake = setTimeout(schedule, delay);
						return;
					}
					if (!write("googleGate", { ticket, until: deadline + 500 }) || read("googleGate").ticket !== ticket) return complete("F");
					const group = groups[next++];
					let answered = false;
					function reply(err, response, data) {
						if (answered || closed || ended) return;
						answered = true;
						let error = "";
						try {
							const status = parseInt(String(response?.status ?? response?.statusCode ?? "").replace(/^HTTP\/\S+\s+/i, ""), 10);
							if (status >= 300 && status <= 599) error = "H" + status;
							else if (err) error = /timeout|timed? ?out|-1001|超时/i.test(String(err)) ? "WAIT" : "NET";
							else if (status !== 200) error = "HTTP";
							else error = decode(group, data);
						} catch {
							error = "DATA";
						}
						try {
							if (error && error !== "ALIGN") pause(error, response?.headers);
							else if (!error) {
								const last = read("googlePause");
								if (last.reason === "H429" && last.until <= Date.now()) write("googlePause", {});
							}
							if (read("googleGate").ticket === ticket) write("googleGate", { until: at + 500 });
						} catch {
							return complete(error || "F");
						}
						if (error && error !== "ALIGN") return complete(error);
						if (error) for (const item of group.items) failed.set(item, error);
						schedule();
					}
					try {
						const timeoutMs = Math.min(5800, left);
						$httpClient.get({ url: endpoint + group.q, timeout: Math.ceil(timeoutMs / 1000), "auto-redirect": false, "auto-cookie": false }, reply);
					} catch {
						reply("network");
					}
				} catch {
					complete("J");
				}
			}
			if (typeof setTimeout === "function") timer = setTimeout(() => complete("WAIT"), Math.max(1, deadline - Date.now()));
			return schedule();
		}
		if (!save(lang, own, index, parsed)) return send("F");
		if (other.session !== session || !other.files.length) {
			const failure = read("error." + kind);
			if (failure.list === own.list) return send("L" + failure.code);
			const otherTracks = state.tracks.filter((t) => t.kind === peer);
			if (otherTracks.some((t) => own.groups.includes(t.group))) return send("S");
			if (otherTracks.length) return send("SG");
			if (lang === "E" && state.tracks.some((t) => t.traditional && own.groups.includes(t.group))) return send("ST");
			return send("S0");
		}
		if (!own.groups.some((g) => other.groups.includes(g))) return send("G");
		const candidates = [];
		let miss = "W",
			best = -1,
			score = 0,
			cachedScore = 0;
		function collect(saved, source = "C") {
			if (saved.mapped !== mapped) {
				miss = "T";
				return;
			}
			miss = "N";
			const wrap = 2 ** 33 / 90,
				diff = saved.offset - offset;
			const delta = diff - Math.round(diff / wrap) * wrap;
			for (const [start, end, value] of saved.cues) candidates.push({ start: start + delta, end: end + delta, value, source });
		}
		// 先复用下载过的字幕。每次响应最多补一个重叠时间最长的分片。
		// Reuse cached cues first. Fetch at most one segment with the greatest overlap per response.
		for (let i = 0; i < other.files.length; i++) {
			const f = other.files[i],
				overlap = Math.min(f.end, file.end) - Math.max(f.start, file.start);
			if (overlap <= 0) continue;
			if (file.period !== f.period) {
				miss = "T";
				continue;
			}
			const saved = read(peer + "." + (i % slots));
			if (saved.list === other.list && saved.index === i && now >= saved.at && now - saved.at < 180000) {
				collect(saved);
				cachedScore = Math.max(overlap, cachedScore);
			} else if (overlap > score) {
				score = overlap;
				best = i;
			}
		}
		const sorted = () => candidates.sort((a, b) => a.start - b.start);
		if (best < 0 || score <= cachedScore) return send(miss, sorted());
		if (concurrent) return send("B", sorted());
		const f = other.files[best];
		if (other.files.some((x, i) => i !== best && x.full === f.full) || own.files.some((x) => x.full === f.full)) return send("U", sorted());
		return request({ ...f, route: other.directory + f.route }, "cue", state, (error, data) => {
			if (read("master").session !== state.session || read(lang).list !== own.list || read(peer).list !== other.list) return send("X");
			if (error) return send(error, sorted());
			const fresh = parse(data);
			if (!fresh || fresh.invalid) return send("R", sorted());
			const entry = save(peer, other, best, fresh);
			if (!entry) return send("F", sorted());
			collect(entry, "A");
			return send(miss, sorted());
		});
	} catch {
		fail();
	}
})();
