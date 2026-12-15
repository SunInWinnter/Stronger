"""Dump every distinct name token with counts, so the dictionary can be completed."""
import collections
import json
import re
import sys

sys.stdout.reconfigure(encoding="utf-8")
d = json.load(open("tmp/exercises_enriched.json", encoding="utf-8"))
tok = collections.Counter()
for r in d:
    n = re.sub(r"[^a-z0-9 ]+", " ", r["name"].lower())
    for t in n.split():
        tok[t] += 1

# also dump full distinct names sorted for review
names = sorted({r["name"] for r in d})
with open("tmp/all_names.txt", "w", encoding="utf-8") as f:
    for nm in names:
        f.write(nm + "\n")

with open("tmp/all_tokens.txt", "w", encoding="utf-8") as f:
    for t, c in tok.most_common():
        f.write(f"{t}\t{c}\n")

print(f"{len(tok)} distinct tokens, {len(names)} distinct names")
print("tokens:", " ".join(tok.keys()))
