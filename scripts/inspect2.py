import json, collections, sys
sys.stdout.reconfigure(encoding='utf-8')

d = json.load(open('tmp/exercises.json', encoding='utf-8'))

print('=== target counts ===')
for k, v in collections.Counter(r['target'] for r in d).most_common():
    print(f'{v:>5}  {k}')

print('\n=== body_part counts ===')
for k, v in collections.Counter(r['body_part'] for r in d).most_common():
    print(f'{v:>5}  {k}')

print('\n=== secondary muscles sample ===')
sec = collections.Counter()
for r in d:
    s = r.get('secondary_muscles')
    if s:
        sec[str(s)[:120]] += 1
for k, v in sec.most_common(15):
    print(f'{v:>5}  {k}')

print('\n=== language keys ===')
print(list(d[0]['instructions'].keys()))

print('\n=== zh instruction sample ===')
for r in d[:3]:
    print('---', r['name'], '| target:', r['target'])
    print('   zh:', (r['instructions'].get('zh') or '')[:300])
    print('   steps:', json.dumps(r.get('instruction_steps'), ensure_ascii=False)[:300])

print('\n=== gif_url samples ===')
for r in d[:5]:
    print(r['gif_url'])

print('\n=== category/equipment ===')
print(collections.Counter(r['category'] for r in d).most_common())
print(collections.Counter(r['equipment'] for r in d).most_common(12))

print('\n=== muscle_group sample ===')
print(collections.Counter(str(r.get('muscle_group'))[:60] for r in d).most_common(10))
