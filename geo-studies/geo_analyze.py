#!/usr/bin/env python3
"""Analiză BEFORE/AFTER: mențiune AiVenture, citare domenii proprii, concurenți citați."""
import json,sys,re,collections
from urllib.parse import urlparse
OWN=["aiventure","5thelement","3webobs","ai-lens","firmsfinder","eu-ai-act","aireadyinjector","b2b-ai-library","the3webs","eu-112"]
raw,out=sys.argv[1],sys.argv[2]
rows=[json.loads(l) for l in open(raw,encoding='utf-8')]
rows=[r for r in rows if r.get("status")=="OK"]
per=collections.defaultdict(lambda:{"n":0,"mention":0,"cite_own":0})
comp=collections.Counter(); compq=collections.defaultdict(set)
for r in rows:
    t=(r.get("output_text") or "").lower()
    doms=[urlparse(c["url"]).netloc.replace("www.","") for c in r.get("citations") or []]
    k=(r["question_id"],r["mode"]); p=per[k]; p["n"]+=1
    if any(o in t for o in OWN): p["mention"]+=1
    if any(any(o in d for o in OWN) for d in doms): p["cite_own"]+=1
    for d in set(doms):
        if not any(o in d for o in OWN) and "openai.com" not in d:
            comp[d]+=1; compq[d].add(r["question_id"])
res={"rows":len(rows),"per_question":[{"q":q,"mode":m,**v} for (q,m),v in sorted(per.items())],
     "top_cited_domains":[{"domain":d,"citations":c,"questions":sorted(compq[d])} for d,c in comp.most_common(25)]}
def agg(g,m):
    xs=[v for (q,mm),v in per.items() if mm==m and q[0]==g]
    n=sum(x["n"] for x in xs); return {"answers":n,"mention":sum(x["mention"] for x in xs),"cite_own":sum(x["cite_own"] for x in xs)}
res["summary"]={f"{g}_{m}":agg(g,m) for g in "AK" for m in "AB"}
json.dump(res,open(out,"w"),ensure_ascii=False,indent=1)
print(json.dumps(res["summary"],indent=1)); print("TOP:",[(x["domain"],x["citations"]) for x in res["top_cited_domains"][:15]])
