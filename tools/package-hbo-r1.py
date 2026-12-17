"""Generate the two test modules from ac.5 and the Shadowrocket template."""
from pathlib import Path
import json,re,hashlib
out=Path('testing/hbo-r1')
base='https://raw.githubusercontent.com/c0n2/Universal/6783f0dec6e243c9efdc742603c85fe289f01964/testing/hbo-r1/'
old='https://github.com/DualSubs/Universal/releases/download/v1.7.5/'
def module(s,ext):
    lines=s.splitlines(keepends=True)
    lines[0]='#!name = AC forever HBO R1 ('+ext+')\n'
    for i,line in enumerate(lines):
        if re.search(r'DualSubs\.(?:HBO)?Max\.(?:M3U8|Composite)\.',line):
            lines[i]=line.replace(old,base)
    body=''.join(lines)
    assert body.count(base)==6 and body.count(base+'Manifest.')==4 and body.count(base+'Composite.')==2
    assert '{{' not in body and '(cbcs|ctr|unenc|una-cbcs)-all-' in body
    (out/('AC-HBO-R1.'+ext)).write_text(body)
p=Path('AC-forever.plugin').read_bytes()
assert hashlib.sha256(p).hexdigest()=='27b8d9433f3f2ee141d4d31c0c8edcc2d7237e26460c74ca99b14711eeecf67e'
module(p.decode(),'plugin')
pkg=json.loads(Path('package.json').read_text())
s=Path('template/shadowrocket.handlebars').read_text()
s=s.replace('{{inline (@package \'description\')}}',pkg['description'].replace('\n','\\n')).replace('{{now "yyyy-MM-dd HH:mm:ss"}}','2026-12-17 00:00:00')
s=re.sub(r"{{@package '([^']+)'}}",lambda m:pkg[m[1]] if m[1]!='contributors' else ', '.join(pkg[m[1]]),s)
module(s,'srmodule')
