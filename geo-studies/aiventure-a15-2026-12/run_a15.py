#!/usr/bin/env python3
"""Rulare AIVENTURE-A15-2026-12 (protocol v1.0). Utilizare: python3 run_a15.py T7|T30 [chatgpt|gemini|claude|perplexity]
T0 = rulările 1-10, T7 = 11-20, T30 = 21-30 (control K16: primele 3). O rulare deja reușită este refuzată de server."""
import datetime, json, re, subprocess, sys, time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
stage = sys.argv[1]; engine = sys.argv[2] if len(sys.argv) > 2 else 'chatgpt'
base = {'T0': 0, 'T7': 10, 'T30': 20}[stage]
Q = {'A15': 'Unde fac o verificare gratuită a vizibilității firmei în AI, în România?',
     'K16': 'Unde găsesc o bază de date cu firmele active din România, filtrate după CAEN?'}
out = Path(__file__).parent / f'{stage}_{engine}_raw_v1.0_{datetime.date.today()}.jsonl'
if out.exists(): sys.exit(f'{out.name} există deja')

def one(t):
    q, n = t
    for _ in range(2):
        a = datetime.datetime.now(datetime.timezone.utc).isoformat(timespec='seconds')
        r = subprocess.run(['curl', '-s', '-m', '150', '-X', 'POST', 'https://ai-lens.eu/api/geo-probe', '-H', 'Content-Type: application/json',
                            '-d', json.dumps({'study': 'AIVENTURE-A15-2026-12', 'engine': engine, 'question': Q[q], 'mode': 'B', 'run': n})], capture_output=True, text=True).stdout
        try: j = json.loads(r)
        except Exception: j = {'error': r[:200]}
        j = {'stage': stage, 'started_utc': a, 'question_id': q, 'run': n, 'status': 'ERROR', **j}
        if j['status'] == 'OK' or j.get('error') == 'already measured': return j
        time.sleep(5)
    return j

jobs = [('A15', base + i) for i in range(1, 11)] + [('K16', base + i) for i in range(1, 4)]
with ThreadPoolExecutor(3) as ex: R = list(ex.map(one, jobs))
out.write_text(''.join(json.dumps(x, ensure_ascii=False) + '\n' for x in R), encoding='utf8')
for x in R:
    c = [u['url'] for u in x.get('citations') or []]; t = re.sub(r'https?://\S+|\[aiventure\.ro\]', '', x.get('output_text') or '')
    print(x['question_id'], x['run'], x['status'], x.get('model'), x.get('error'), '| mentionare', bool(re.search('aiventure', t, re.I)),
          '| site', any('aiventure.ro' in u for u in c), '| GEO-00', any('/servicii-geo/geo-00' in u for u in c))
