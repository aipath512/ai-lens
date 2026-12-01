#!/usr/bin/env python3
"""Rulează un studiu geo-probe: toate întrebările × moduri × repetări. Reia doar ce lipsește."""
import json,sys,os,time,urllib.request,concurrent.futures as cf
qfile,out,study,runs=sys.argv[1],sys.argv[2],sys.argv[3],[int(x) for x in sys.argv[4].split(',')]
Q=json.load(open(qfile,encoding='utf-8'))["questions"]
done=set()
if os.path.exists(out):
    for l in open(out,encoding='utf-8'):
        r=json.loads(l)
        if r.get("status")=="OK": done.add((r["question_id"],r["mode"],r["run"]))
jobs=[(q,m,r) for r in runs for m in ("A","B") for q in Q if (q["id"],m,r) not in done]
print("de rulat:",len(jobs),flush=True)
def call(j):
    q,m,r=j
    body=json.dumps({"study":study,"question":q["text"],"mode":m,"run":r}).encode()
    req=urllib.request.Request("https://ai-lens.eu/api/geo-probe",data=body,headers={"Content-Type":"application/json","User-Agent":"Mozilla/5.0 AiVentureGEO"})
    try: d=json.loads(urllib.request.urlopen(req,timeout=180).read())
    except urllib.error.HTTPError as e:
        try: d=json.loads(e.read())
        except Exception: d={"status":"ERROR","error":f"HTTP {e.code}"}
    except Exception as e: d={"status":"ERROR","error":str(e)}
    d.setdefault("question_id",q["id"]);d.setdefault("mode",m);d.setdefault("run",r)
    return d
with open(out,"a",encoding='utf-8') as f, cf.ThreadPoolExecutor(int(os.environ.get("PAR","4"))) as ex:
    for d in ex.map(call,jobs):
        f.write(json.dumps(d,ensure_ascii=False)+"\n"); f.flush()
        print(d["question_id"],d["mode"],d["run"],d.get("status"),d.get("duration_ms"),(d.get("error") or "")[:80],flush=True)
