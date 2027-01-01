#!/usr/bin/env python3
"""Frozen 75 questions, independent OpenAI calls, independent SerpAPI AI Mode.
Execute after the study is live. No API credentials are stored or printed."""
import argparse, concurrent.futures as cf, json, pathlib, urllib.request, urllib.error, datetime, time
P=pathlib.Path(__file__).resolve().parent
ap=argparse.ArgumentParser()
ap.add_argument('--engines',default='chatgpt,ai_mode')
ap.add_argument('--parallel',type=int,default=6)
ap.add_argument('--smoke',action='store_true')
args=ap.parse_args()
data=json.loads((P/'input.json').read_text())
study=data['study']; endpoint='https://ai-lens.eu/api/geo-probe'
out=P/'raw.jsonl'
done=set()
for file in sorted((P/'raw').glob('batch-*.jsonl'))+[out]:
    if not file.exists(): continue
    for line in file.read_text().splitlines():
        try:
            r=json.loads(line); done.add((r['engine'],r['question_id'],r['run']))
        except (ValueError, KeyError): pass
jobs=[(e,q,n) for e in args.engines.split(',') for n in range(1,4 if e=='chatgpt' else 2) for q in data['questions'] if (e,q['id'],n) not in done]
if args.smoke: jobs=[next(j for j in jobs if j[0]==e) for e in args.engines.split(',') if any(j[0]==e for j in jobs)]
def call(job):
    e,q,n=job
    started=datetime.datetime.now(datetime.timezone.utc).isoformat()
    payload=json.dumps(dict(study=study,engine=e,question=q['question'],mode='B',run=n)).encode()
    req=urllib.request.Request(endpoint,data=payload,headers={'Content-Type':'application/json','User-Agent':'AiVenture-Commercial-75/1.0'})
    try:
        with urllib.request.urlopen(req,timeout=155) as response:
            d=json.load(response); d['http_status']=response.status
    except urllib.error.HTTPError as ex:
        try: d=json.loads(ex.read())
        except Exception: d={'error':f'HTTP {ex.code}'}
        d['http_status']=ex.code
    except Exception as ex: d={'error':str(ex)}
    d.setdefault('status','ERROR')
    d.update(engine=e,question_id=q['id'],run=n,stage=q['stage'],question=q['question'],started_utc=started)
    return d
print(f'pending={len(jobs)}',flush=True)
# Use bounded concurrency; no automatic retry to avoid duplicate charges.
with out.open('a',encoding='utf-8') as f, cf.ThreadPoolExecutor(max_workers=args.parallel) as ex:
    futures=[ex.submit(call,j) for j in jobs]
    for v in cf.as_completed(futures):
        d=v.result()
        f.write(json.dumps(d,ensure_ascii=False)+'\n');f.flush()
        print(d['engine'],d['question_id'],d['run'],d['status'],d.get('duration_ms'),str(d.get('error') or '')[:100],flush=True)
