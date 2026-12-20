"""Naive Python 3 against the pinned JS on the boundary primitives (AWAI-4320, item 839).

Review only: not an Arm D input, not a hidden test. Confirmation tooling.

    python3 -I review/python_naive.py review/boundary-cases.json review/python-naive.json

Each primitive of review/boundary-cases.json is computed the obvious Python 3 way (stdlib only:
re, len, str.strip, str.lower, json, float, urllib.parse). The expected value is `js`, the
pinned JS result. The output lists every primitive and marks where naive Python differs. A
difference is a place a Python arm must not be naive; it is not a defect of the contract.
"""
import json
import math
import re
import sys
from urllib.parse import urlsplit

MAX_SAFE = 2**53 - 1


def encode(value):
    if isinstance(value, float) and not math.isfinite(value):
        return 'NaN' if math.isnan(value) else ('Infinity' if value > 0 else '-Infinity')
    return value


def regex_test(source, flags, subject):
    if flags:
        raise ValueError('the contract regexes carry no flags')
    return re.search(source, subject) is not None


def safe_integer(text):
    value = json.loads(text)
    return isinstance(value, int) and abs(value) <= MAX_SAFE


def to_number(text):
    try:
        return encode(float(text))
    except ValueError:
        return 'NaN'


def json_number(text):
    value = json.loads(text)
    if text.strip() == '-0':
        return '-0' if math.copysign(1, value) < 0 else '0'
    return value


def url_component(kind, text):
    try:
        parts = urlsplit(text)
        if kind == 'url-origin':
            if not parts.hostname:
                return None
            host = parts.netloc.rsplit('@', 1)[-1]
            return f'{parts.scheme}://{host}'
        if kind == 'url-href':
            return parts.geturl()
        if kind == 'url-hostname':
            return parts.hostname
        if kind == 'url-username':
            return parts.username or ''
    except ValueError:
        return None
    raise ValueError(kind)


OPS = {
    'regex-test': lambda a: regex_test(*a),
    'length': lambda a: len(a[0]),
    'json-string': lambda a: len(json.loads(a[0])),
    'trim': lambda a: a[0].strip(),
    'lower': lambda a: a[0].lower(),
    'safe-integer': lambda a: safe_integer(a[0]),
    'to-string': lambda a: str(json.loads(a[0])),
    'to-number': lambda a: to_number(a[0]),
    'json-number': lambda a: json_number(a[0]),
}


def run(primitive):
    kind = primitive['kind']
    try:
        if kind.startswith('url-'):
            return url_component(kind, primitive['args'][0])
        return OPS[kind](primitive['args'])
    except Exception as error:  # a naive implementation that throws where JS does not is a difference
        return {'python-exception': type(error).__name__}


def same(js, py):
    if isinstance(js, bool) or isinstance(py, bool):
        return type(js) is type(py) and js == py
    if isinstance(js, (int, float)) and isinstance(py, (int, float)):
        return js == py
    return js == py


def main(cases_path, out_path):
    with open(cases_path, encoding='utf-8') as handle:
        suite = json.load(handle)
    rows = []
    for primitive in suite['primitives']:
        py = run(primitive)
        rows.append({'id': primitive['id'], 'area': primitive['area'], 'kind': primitive['kind'],
                     'contract': primitive['contract'], 'naive': primitive['naive'],
                     'js': primitive['js'], 'python': py, 'differs': not same(primitive['js'], py)})
    areas = {}
    for row in rows:
        total, diff = areas.get(row['area'], (0, 0))
        areas[row['area']] = (total + 1, diff + (1 if row['differs'] else 0))
    summary = {area: {'primitives': total, 'differ': diff, 'match': total - diff} for area, (total, diff) in sorted(areas.items())}
    report = {
        'schema': 'awai.arm-d.python-naive.v1',
        'status': 'review-only: where naive Python 3 differs from the pinned JS on boundary values; not Arm D inputs',
        'generator': 'review/python_naive.py',
        'python': f'{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}',
        'cases': {'schema': suite['schema'], 'source': suite['source']},
        'summary': {'primitives': len(rows), 'differ': sum(r['differs'] for r in rows), 'areas': summary},
        'differences': [r for r in rows if r['differs']],
        'matches': [r['id'] for r in rows if not r['differs']],
    }
    with open(out_path, 'w', encoding='utf-8') as handle:
        json.dump(report, handle, indent=1, ensure_ascii=True)
        handle.write('\n')
    print(f"python {report['python']}: {report['summary']['differ']}/{len(rows)} primitives differ from the pinned JS")
    for area, row in summary.items():
        print(f'  {area}: {row["differ"]} differ, {row["match"]} match')


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
