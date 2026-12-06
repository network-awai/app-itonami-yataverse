import json, re, hashlib, sys
base = '/tmp/mithril-fund-ref/ontology/dm2/2.02/'
pin = json.load(open(base + 'PIN.json'))
for fn, want in pin['files'].items():
    got = hashlib.sha256(open(base + fn, 'rb').read()).hexdigest()
    assert got == want, (fn, got, want)
    print('pin-ok', fn, file=sys.stderr)
d = json.load(open(base + 'dm2-2.02.json'))
ttl = open(base + 'dm2-2.02.ttl', encoding='utf-8').read()
def short(iri): return iri.rsplit('#', 1)[-1].rsplit('/', 1)[-1]
F = '2026-11-30T10:40:32Z'
facts, seen = [], set()
for c in d.get('classes', []):
    sup = c.get('sub_class_of') or []
    facts.append({'connectorId': 'ops.dm2-class', 'id': 'dm2-' + c['name'],
        'name': c['name'], 'superclass': '|'.join(short(s) for s in sup) or 'none',
        'ideas_kind': c.get('ideas_kind') or 'none',
        'data_groups': '|'.join(c.get('data_groups') or []) or 'none',
        'source_file': 'ontology/dm2/2.02/dm2-2.02.json',
        'ontology/fetched-at': F, 'ontology/confidence': 0.95})
    seen.add(c['name'])
shapes = re.findall(r'^(dm2sh:\S+)\s+a\s+sh:NodeShape\s*;\s*\n\s*sh:property\s+(\S+)\s*;\s*\n\s*sh:targetClass\s+(\S+)\s*\.', ttl, re.M)
print('shapes:', len(shapes), file=sys.stderr)
for name, pref, tgt in shapes:
    facts.append({'connectorId': 'ops.dm2-shape', 'id': 'dm2shape-' + name.split(':')[1],
        'name': name.split(':')[1], 'target_class': short(tgt.rstrip('.')),
        'property_ref': pref.rstrip(';'), 'source_file': 'ontology/dm2/2.02/dm2-2.02.ttl',
        'ontology/fetched-at': F, 'ontology/confidence': 0.95})
json.dump(facts, open('/tmp/dm2-facts.json', 'w'), indent=2, sort_keys=True)
print('facts=' + str(len(facts)))
