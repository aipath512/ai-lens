#!/usr/bin/env python3
"""Competitive Citation Gap Analysis v1.0 — orice firmă, din răspunsurile AI deja colectate (fără apeluri AI noi).
Usage: geo_citation_gap.py raw.jsonl client_domain out.json"""
import json,sys,re,collections,urllib.request,html as H
from urllib.parse import urlparse
raw,client,out=sys.argv[1],sys.argv[2],sys.argv[3]
UA="Mozilla/5.0 (compatible; AiVentureGEOAudit/1.0)"
rows=[json.loads(l) for l in open(raw,encoding='utf-8')]
rows=[r for r in rows if r.get('status')=='OK' and r.get('mode')=='B' and r['question_id'].startswith('A')]
dom=lambda u:urlparse(u).netloc.replace('www.','')
cit=collections.defaultdict(lambda:{"n":0,"q":set(),"urls":collections.Counter(),"snips":[]})
for r in rows:
    t=r.get('output_text') or ''
    sents=re.split(r'(?<=[.!?])\s+|\n+',t)
    for c in r.get('citations') or []:
        d=dom(c['url']); 
        if d.endswith('openai.com') or 'google.com' in d: continue
        e=cit[d]; e["n"]+=1; e["q"].add(r['question_id']); e["urls"][c['url'].split('?')[0]]+=1
        stem=d.split('.')[0].lower()
        for s in sents:
            if stem in s.lower() and len(e["snips"])<3 and s.strip() not in e["snips"]: e["snips"].append(s.strip()[:240])
def feat(u):
    try:
        h=urllib.request.urlopen(urllib.request.Request(u,headers={"User-Agent":UA}),timeout=20).read().decode('utf-8','replace')
    except Exception as ex: return {"error":str(ex)[:80]}
    txt=H.unescape(re.sub(r'<[^>]+>',' ',re.sub(r'<script.*?</script>|<style.*?</style>','',h,flags=re.S)))
    txt=re.sub(r'\s+',' ',txt); low=txt.lower()
    types=sorted(set(re.findall(r'"@type"\s*:\s*"([^"]+)"',h)))
    return {"title":(re.search(r'<title[^>]*>(.*?)</title>',h,re.S) or [None,''])[1].strip()[:120],
      "words":len(txt.split()),"prices":len(re.findall(r'\d[\d.]*\s*(lei|ron|€|eur)\b',low)),
      "case_study":any(k in low for k in ('studiu de caz','studii de caz','case stud','rezultate','înainte','before')),
      "lists_agencies":low.count('agenți')+low.count('agentii')>=5,
      "faq":'FAQPage' in types,"schema":types[:12],
      "mentions_geo":low.count('geo'),"mentions_chatgpt":low.count('chatgpt')}
top=sorted(cit.items(),key=lambda x:-x[1]["n"])[:10]
res={"client":client,"answers":len(rows),"competitors":[]}
for d,e in top:
    best=e["urls"].most_common(1)[0][0]
    kind="lista_agentii" if re.search(r'agent|top|index|clasament',best) else ("pagina_serviciu" if re.search(r'servic|geo|aeo|ai',urlparse(best).path) else "homepage/altul")
    res["competitors"].append({"domain":d,"citations":e["n"],"questions":sorted(e["q"]),"top_url":best,"page_type":kind,"why_snippets":e["snips"],"features":feat(best)})
own=[f"https://{client}/servicii-geo/",f"https://{client}/agentie-geo-romania/",f"https://{client}/seo-chatgpt-bucuresti/"]
res["client_pages"]={u:feat(u) for u in own}
json.dump(res,open(out,'w'),ensure_ascii=False,indent=1)
for c in res["competitors"]:
    f=c["features"]; print(f'{c["citations"]:>3} {c["domain"]:<18} {c["page_type"]:<16} {c["top_url"][:60]:<60} words={f.get("words")} prices={f.get("prices")} case={f.get("case_study")} list={f.get("lists_agencies")} faq={f.get("faq")}')
print('--- AiVenture')
for u,f in res["client_pages"].items(): print(u, 'words=',f.get('words'),'prices=',f.get('prices'),'case=',f.get('case_study'),'faq=',f.get('faq'))
