"""生成电视端 Universal 测试配置。 / Build TV Universal test profiles."""
from pathlib import Path
from hashlib import sha256
from urllib.request import urlopen
import os
import re
import yaml

out = Path(__file__).resolve().parent
ac = out.parent
clean = ac / "tv12-clean"
runtime = (clean / "HBO.response.js").read_text()
snippet = (out / "google.js.in").read_text()
tv = (clean / "AC-HBO-TV12-Clean.plugin").read_text()
patterns = [line.split()[1] for line in tv.splitlines() if line.startswith("http-response ")]
assert len(patterns) == 2
loon_url = re.search(r"script-path=([^,]+)", tv)[1]
stash_name = "DualSubs.Universal.stoverride"
release = "https://github.com/DualSubs/Universal/releases/download/"
local = os.environ.get("AC_STASH")
data = Path(local).read_bytes() if local else urlopen(release+"v1.8.4/"+stash_name,timeout=30).read()
assert sha256(data).hexdigest()=="7085da70b6f91e8b0de07e3d7cdf12213d53791592327416e6fc89a24cf9e798"
pin = "5331c6359bece667671fb2d928f6e60faf044da9"
prefix = "https://raw.githubusercontent.com/c0n2/Universal/"+pin+"/ac/rc2-tv/"

# 新脚本沿用 TV12 的分支与行为。秒制客户端保持毫秒制的本地计时器。
# Keep the TV12 paths and leave local JavaScript timers in milliseconds on seconds-based clients.
google = runtime.replace('AC.TV12.', 'AC.TV13G.')
google = google.replace("const tracks = [],", r'''const hasChinese = lines.some(
			(line) => /^#EXT-X-MEDIA:/i.test(line) && /TYPE\s*=\s*"?SUBTITLES/i.test(line) &&
				/(?:LANGUAGE\s*=\s*"?(?:zh|cmn|chi|zho)|Chinese|中文|简体|繁體)/i.test(line),
		);
		const tracks = [],''')
google = google.replace('const signature = id(url +', 'const signature = id(String(hasChinese) + url +')
google = google.replace('{ tracks, signature, session:', '{ tracks, hasChinese, signature, session:')
anchor = '\t\tif (other.session !== session || !other.files.length) {'
assert google.count(anchor)==1 and google.count("hasChinese")==3
google = google.replace(anchor, snippet + anchor)
for name, code in (("HBO",runtime),("HBO.Google",google)):
    compat = code.replace("timeout: budget,", "timeout: Math.ceil(budget / 1000),").replace("timeout: 2500,", "timeout: 3,")
    assert "timeout: Math.ceil" in compat
    (out/(name+".compat.js")).write_text(compat)
    if name=="HBO.Google":
        (out/"HBO.Google.loon.js").write_text(code)

def generate(translate):
    """创建三个互斥的客户端入口。 / Produce one profile for each client."""
    suffix = "-Google" if translate else ""
    title = "AC Universal TV RC2"+suffix
    stem = "AC-Universal-TV-RC2"+suffix
    desc = "HBO 官方英简优先，缺中文时将英文字幕文本发送给 Google 翻译（实验）" if translate else "HBO 官方英简双字幕，HBO 不使用机器翻译"
    desc += "。单独启用，勿叠加 Universal 或 AC HBO。"
    script = "HBO.Google" if translate else "HBO"
    compat = prefix+script+".compat.js"
    loon = prefix+"HBO.Google.loon.js" if translate else loon_url
    for ext in ["plugin","srmodule"]:
        lines=(ac/("AC-Universal-RC1."+ext)).read_text().splitlines()
        final=[]
        replaced=0
        for line in lines:
            if line.startswith("#!name"): line="#!name = "+title
            if line.startswith("#!desc"): line="#!desc = "+desc
            if line.startswith("#!date"): line="#!date = 2026-12-18"
            if "AC-HBO-" in line:
                if not replaced:
                    for rule,tag in zip(patterns,["Playlist","VTT"]):
                        label="AC-HBO-RC2"+suffix+"-"+tag
                        if ext=="plugin":
                            final.append(f"http-response {rule} requires-body=1, script-path={loon}, tag={label}, timeout=4")
                        else:
                            final.append(f"{label} = type=http-response, pattern={rule}, requires-body=1, script-path={compat}, timeout=4")
                replaced+=1
                continue
            final.append(line)
        assert replaced==3
        (out/(stem+"."+ext)).write_text("\n".join(final)+"\n")

    # 只更换 HBO 规则和 Disney+ 的四条引用，其他平台保留发布版配置。
    # Replace HBO and four Disney+ references, keeping other services on the released profile.
    obj=yaml.safe_load(data)
    obj.update(name=title,desc=desc,date="2026-12-18")
    http=obj["http"]
    providers=obj["script-providers"]
    name="AC-HBO-RC2"+suffix
    providers[name]={"url":compat,"interval":86400}
    kept=[]
    hbo=disney=0
    for item in http["script"]:
        match=item["match"]
        if r"\.pro?d\.media\.(h264\.io|max\.com)" in match or r"\.hbo" in match or r"\.e\.hbo" in match:
            if hbo==0:
                for rule in patterns:
                    kept.append({"match":rule,"name":name,"type":"response","require-body":True,"timeout":4})
            hbo+=1
            continue
        if r"\/disney\/" in match:
            disney+=1
            item["match"]=match.replace("(una-)?(cbcs|ctr)", "(cbcs|ctr|unenc|una-cbcs|una-ctr)")
            original=providers[item["name"]]
            label="AC-Disney-"+str(disney)
            providers[label]={**original,"url":original["url"].replace("/v1.8.4/","/v1.7.5/")}
            item["name"]=label
        kept.append(item)
    assert hbo==8 and disney==4
    http["script"]=kept
    for host in tv.split("hostname = ")[1].strip().split(", "):
        if host not in http["mitm"]: http["mitm"].append(host)
    assert all(i["name"] in providers for i in kept)
    (out/(stem+".stoverride")).write_text(yaml.safe_dump(obj,allow_unicode=True,sort_keys=False,width=2000))

for flag in (False,True):
    generate(flag)
