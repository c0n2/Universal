// 仅观察原始清单，不发起请求或改写播放地址。
// Observe native HLS only. No outbound requests or playlist edits.
(function () {
	const key = "AC.TV10.",
		url = $request.url,
		original = $response.body;
	if (typeof original !== "string" || !/^\s*#EXTM3U/.test(original)) return $done({});
	const master = /^#EXT-X-STREAM-INF:/m.test(original);
	if (!master && !/\.(?:web)?vtt(?:[?#]|\s|$)/im.test(original)) return $done({});
	try {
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
		const lines = original.split(/\r?\n/).map((x) => x.trim());
		const state = JSON.parse($persistentStore.read(key + "master") || "{}");
		if (master) {
			const tracks = [];
			for (const line of lines) {
				if (!/^#EXT-X-MEDIA:/i.test(line)) continue;
				const a = {};
				const attrs = /([A-Z0-9-]+)\s*=\s*(?:"([^"]*)"|([^,\r\n]*))/gi;
				let m;
				while ((m = attrs.exec(line))) a[m[1].toUpperCase()] = (m[2] ?? m[3]).trim();
				if (a.TYPE !== "SUBTITLES" || !a.URI || !a["GROUP-ID"]) continue;
				const abs = resolve(url, a.URI).split("#")[0];
				if (!abs) continue;
				const lang = a.LANGUAGE || "",
					name = a.NAME || "";
				const en = /^(?:en|eng)(?:[-_ ]|$)/i.test(lang) || /^(?:english\b|英文|英语|英語)/i.test(name);
				const zh = /^(?:zh|cmn|zho|chi)(?:[-_ ]|$)/i.test(lang) || /^(?:chinese|简体中文|繁體中文|中文)/i.test(name);
				const traditional = /hant|zh[-_](?:tw|hk|mo)|traditional|繁[體体]/i.test(lang + " " + name);
				const simplified = /hans|zh[-_](?:cn|sg)|simplified|简体|簡體/i.test(lang + " " + name);
				const kind = a.FORCED === "YES" || en === zh ? "-" : en ? "E" : traditional ? "-" : simplified ? "Z" : "U";
				tracks.push({ kind, group: id(a["GROUP-ID"]), full: id(abs), path: unsigned(abs) });
			}
			for (const t of tracks) if (t.kind === "U") t.kind = tracks.some((x) => x.group === t.group && x.kind === "Z") ? "-" : "Z";
			const signature = id(url + "\n" + JSON.stringify(tracks));
			if (state.signature !== signature) {
				const session = signature + "." + Date.now();
				$persistentStore.write(JSON.stringify({ tracks, signature, session }), key + "master");
			}
		} else if (state.tracks) {
			const full = id(url),
				path = unsigned(url);
			let matches = state.tracks.filter((t) => t.full === full);
			if (!matches.length) matches = state.tracks.filter((t) => t.path === path);
			const track = matches[0];
			if (track && track.kind !== "-" && matches.every((t) => t.full === track.full && t.kind === track.kind)) {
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
						if (!Number.isFinite(duration) || duration <= 0) throw Error();
						const abs = segment(line) ? resolve(url, line).split("#")[0] : "";
						if (abs) files.push({ full: id(abs), path: unsigned(abs), start, end: start + duration, period });
						start += duration;
						duration = 0;
					}
				}
				const entry = { session: state.session, groups: matches.map((t) => t.group), list: id(state.session + track.full + id(original)), files };
				$persistentStore.write(JSON.stringify(entry), key + track.kind);
			}
		}
	} catch {}
	$done({});
})();
