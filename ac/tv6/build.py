"""从 TV5 生成电视测试版 / Build the TV probe from TV5."""
from pathlib import Path
out=Path(__file__).resolve().parent
for name in ["Manifest","Composite.Subtitles"]:
    fn=name+".response.bundle.js"
    s=(out.parent/"tv5"/fn).read_text().replace("AC.TV5.","AC.TV6.").replace("[AC5 ","[AC6 ").replace("OTPXB0NZGUF","OTPXB0NZGUFLKHRDE")
    if name=="Manifest":
        s=s[:s.index("  const headers=")]+(out/"media.js").read_text()+"\nfinish({});\n})($done);\n"
    (out/fn).write_text(s)
