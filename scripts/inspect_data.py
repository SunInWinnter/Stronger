import json, collections, sys, io, os

sys.stdout.reconfigure(encoding='utf-8')
d = json.load(open('tmp/exercises.json', encoding='utf-8'))
print('records:', len(d))
print('keys of first:', list(d[0].keys()))
print(json.dumps(d[0], ensure_ascii=False)[:1500])
print('---- target fields union ----')
allkeys = collections.Counter()
for r in d:
    for k in r: allkeys[k]+=1
for k,v in allkeys.most_common(): print(f'{v:>6} {k}')
print('---- sample target values ----')
for r in d[:3]:
    print(r.get('name'), '|', r.get('target'), '|', r.get('bodyPart'), '|', r.get('equipment'), '|', r.get('secondaryMuscles'))
