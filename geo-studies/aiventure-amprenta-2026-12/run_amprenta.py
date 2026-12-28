#!/usr/bin/env python3
"""Rulare AIVENTURE-AMPRENTA-2026-12 (protocol v1.0). Utilizare: python3 run_amprenta.py T0|T30"""
import datetime, json, re, subprocess, sys, time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
H = Path(__file__).parent; stage = sys.argv[1]; base = {'T0': 0, 'T30': 20}[stage]
Q = json.loads((H / 'intrebari_v1.0_2026-12-28.json').read_text(encoding='utf8'))
out = H / f'{stage}_chatgpt_raw_v1.0_{datetime.date.today()}.jsonl'
if out.exists(): sys.exit(f'{out.name} există deja')
def one(t):
    q, n = t
    for _ in range(2):
        a = datetime.datetime.now(datetime.timezone.utc).isoformat(timespec='seconds')
        r = subprocess.run(['curl', '-s', '-m', '150', '-X', 'POST', 'https://ai-lens.eu/api/geo-probe', '-H', 'Content-Type: application/json', '-d', json.dumps({'study': 'AIVENTURE-AMPRENTA-2026-12', 'engine': 'chatgpt', 'question': Q[q], 'mode': 'B', 'run': n})], capture_output=True, text=True).stdout
        try: j = json.loads(r)
        except Exception: j = {'error': r[:200]}
        j = {'stage': stage, 'started_utc': a, 'question_id': q, 'run': n, 'status': 'ERROR', **j}
        if j['status'] == 'OK' or j.get('error') == 'already measured': return j
        time.sleep(5)
    return j
with ThreadPoolExecutor(4) as ex: R = list(ex.map(one, [(q, base + i) for q in Q for i in range(1, 11)]))
out.write_text(''.join(json.dumps(x, ensure_ascii=False) + '\n' for x in R), encoding='utf8')
N = {'AiVenture': 'aiventure', 'Websem': 'websem', 'gr.AI': r'gr-ai\.ro|\bgr\.ai\b', 'TargetWeb': r'targetweb|\btgw\b', 'Vivinet': 'vivinet', 'DASEO': 'daseo', 'Northform': 'northform', 'Citabil': 'citabil', 'BlueDot Fusion': 'bluedot', 'Omniflux': 'omniflux'}
ev = {'stage': stage, 'model': sorted({str(x.get('model')) for x in R}), 'intrebari': {}}; cost = 0
for q in Q:
    X = [x for x in R if x['question_id'] == q and x['status'] == 'OK']; T = {x['run']: re.sub(r'https?://\S+|\(\[[^\]]*\]', '', x['output_text']) for x in X}; dom = {}
    for x in X:
        cost += x['usage']['input_tokens'] * 2e-6 + x['usage']['output_tokens'] * 12e-6 + .01 * x['web_search_calls']
        for d in {re.sub(r'https?://(www\.)?', '', c['url']).split('/')[0] for c in x['citations']}: dom[d] = dom.get(d, 0) + 1
    ev['intrebari'][q] = {'text': Q[q], 'reusite': len(X), 'mentiuni_rulari': {n: [r for r, t in T.items() if re.search(p, t, re.I)] for n, p in N.items()}, 'aiventure_pagini_citate': sorted({c['url'].split('?')[0] for x in X for c in x['citations'] if 'aiventure.ro' in c['url']}), 'domenii_citate': dict(sorted(dom.items(), key=lambda z: -z[1])[:15])}
    print(q, len(X), {n: len(v) for n, v in ev['intrebari'][q]['mentiuni_rulari'].items() if v}, ev['intrebari'][q]['aiventure_pagini_citate'], ev['intrebari'][q]['domenii_citate'])
ev['cost_estimat_usd'] = round(cost, 2); print('model', ev['model'], 'cost ~', ev['cost_estimat_usd'])
(H / out.name.replace('raw', 'evaluare').replace('.jsonl', '.json')).write_text(json.dumps(ev, ensure_ascii=False, indent=1), encoding='utf8')
