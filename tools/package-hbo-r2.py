from pathlib import Path
out=Path("testing/hbo-r2")
base="https://raw.githubusercontent.com/c0n2/Universal/f3262d006bc7594d35a7c4766ddb3a70a298b2a4/testing/hbo-r2/"
hosts="*.prod.media.max.com, *.prd.media.max.com, *.prod.media.h264.io, *.prd.media.h264.io, manifests.api.hbo.com, manifests.v2.api.hbo.com, *.hbomaxcdn.com"
root=r"^https?:\/\/(?:[^\/]+\.pro?d\.media\.(?:max\.com|h264\.io)|manifests(?:\.v2)?\.api\.hbo\.com|[^\/]+\.hbomaxcdn\.com)(?::443)?\/[^?]*"
rules=[
 ("Playlist",root+r"\.m3u8(?:\?|$)",base+"Manifest.response.bundle.js"),
 ("VTT",root+r"\.(?:web)?vtt(?:$|\?(?!.*subtype=(?:Translate|External)))",base+"Composite.Subtitles.response.bundle.js"),
 ("Translate",root+r"\.(?:web)?vtt\?.*subtype=Translate","https://github.com/DualSubs/Universal/releases/download/v1.7.5/Translate.response.bundle.js")]
for ext in ["plugin","srmodule"]:
    loon=ext=="plugin"
    header="#!name = AC HBO R2\n#!desc = HBO only - local diagnostics\n"
    if not loon:header+="[General]\nforce-http-engine-hosts = %APPEND% "+hosts+"\n"
    lines=[header+"[Script]"]
    for name,pattern,url in rules:
        tag="AC-HBO-R2-"+name
        if loon: lines.append(f"http-response {pattern} requires-body=1, script-path={url}, tag={tag}, timeout=15")
        else: lines.append(f"{tag} = type=http-response, pattern={pattern}, requires-body=1, script-path={url}, timeout=15")
    lines.append("\n[MITM]\nhostname = "+("" if loon else "%APPEND% ")+hosts+"\n")
    (out/("AC-HBO-R2."+ext)).write_text("\n".join(lines))
