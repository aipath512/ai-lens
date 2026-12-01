#!/usr/bin/env python3
"""GEO audit v1.0 — observare din exterior, orice site (nu depinde de Cloudflare).
Usage: geo_audit.py https://site.tld outdir"""
import sys, re, json, time, hashlib, urllib.request, concurrent.futures as cf
from urllib.parse import urljoin
UA="Mozilla/5.0 (compatible; AiVentureGEOAudit/1.0)"
AI_BOTS=["GPTBot","OAI-SearchBot","ChatGPT-User","ClaudeBot","Claude-SearchBot","PerplexityBot","Google-Extended","Bingbot","Applebot-Extended"]
def get(u):
    try:
        r=urllib.request.urlopen(urllib.request.Request(u,headers={"User-Agent":UA}),timeout=25)
        return r.status, r.read().decode("utf-8","replace")
    except urllib.error.HTTPError as e: return e.code,""
    except Exception as e: return 0,str(e)
def ld(h):
    out,errs=[],0
    for m in re.findall(r'<script[^>]*application/ld\+json[^>]*>(.*?)</script>',h,re.S|re.I):
        try: d=json.loads(m)
        except Exception: errs+=1; continue
        for x in (d if isinstance(d,list) else [d]):
            for n in (x.get("@graph",[x]) if isinstance(x,dict) else []):
                if isinstance(n,dict): out.append(n)
    return out,errs
def t(rx,h):
    m=re.search(rx,h,re.S|re.I); return re.sub(r"\s+"," ",m.group(1)).strip() if m else ""
def page(u):
    s,h=get(u); nodes,errs=ld(h)
    types=sorted({(n.get("@type") if isinstance(n.get("@type"),str) else ",".join(n.get("@type") or [])) or "FARA_TYPE" for n in nodes})
    return {"url":u,"status":s,"title":t(r"<title[^>]*>(.*?)</title>",h),
      "desc":t(r'<meta[^>]+name=["\']description["\'][^>]+content=["\']([^"\']*)',h),
      "canonical":t(r'<link[^>]+rel=["\']canonical["\'][^>]+href=["\']([^"\']*)',h),
      "h1":t(r"<h1[^>]*>(.*?)</h1>",re.sub(r"<(?!/?h1)[^>]+>","",h)),
      "jsonld_types":types,"jsonld_parse_errors":errs,"cui_visible":"51415878" in re.sub(r"<script.*?</script>","",h,flags=re.S),
      "eur":len(re.findall(r"€|\bEUR\b",h)),"lei":len(re.findall(r"\blei\b|\bRON\b",h)),
      "sha256":hashlib.sha256(h.encode()).hexdigest()}
def main(site,out):
    t0=time.time(); rep={"site":site,"date":time.strftime("%Y-%m-%d %H:%M")}
    s,r=get(urljoin(site,"/robots.txt")); rep["robots_status"]=s
    rep["robots_bots"]={b:(b.lower() in r.lower()) for b in AI_BOTS}
    rep["robots_disallow_all"]=bool(re.search(r"user-agent:\s*\*\s*\n\s*disallow:\s*/\s*$",r,re.I|re.M))
    s,l=get(urljoin(site,"/llms.txt")); rep["llms_status"]=s; rep["llms_len"]=len(l)
    s,sm=get(urljoin(site,"/sitemap.xml")); urls=re.findall(r"<loc>(.*?)</loc>",sm) or [site]
    rep["sitemap_count"]=len(urls)
    with cf.ThreadPoolExecutor(8) as ex: rep["pages"]=list(ex.map(page,urls))
    rep["seconds"]=round(time.time()-t0,1)
    json.dump(rep,open(out,"w"),ensure_ascii=False,indent=1)
if __name__=="__main__": main(sys.argv[1],sys.argv[2])
