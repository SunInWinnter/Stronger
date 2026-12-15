"""Extract the JSON payload from a --dump-dom HTML file."""
import html
import json
import re
import sys

sys.stdout.reconfigure(encoding="utf-8")

path = sys.argv[1]
out = sys.argv[2] if len(sys.argv) > 2 else None
s = open(path, encoding="utf-8", errors="ignore").read()
m = re.search(r'<div id="out">(.*?)</div>', s, re.S)
if not m:
    print("no #out div found")
    sys.exit(1)
raw = html.unescape(m.group(1))
if raw.strip() == "pending":
    print("still pending - script did not run")
    sys.exit(1)
data = json.loads(raw)
if out:
    json.dump(data, open(out, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"wrote {out}")
print("viewBox:", data.get("viewBox"), "w:", data.get("width"), "h:", data.get("height"))
for L in data.get("layers", []):
    print(f"  layer {L['id']:<8} {str(L.get('label')):<12} disp={L.get('display','')[:22]:<24} "
          f"bbox={L['bbox']} paths={L['nPaths']} texts={L['nTexts']} imgs={L['nImages']}")
print(f"texts: {len(data.get('texts',[]))}  lines: {len(data.get('lines',[]))}")
