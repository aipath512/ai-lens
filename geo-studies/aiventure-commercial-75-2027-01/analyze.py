#!/usr/bin/env python3
"""Generate auditable observation matrix, source URL inventory and candidate page line matches.
No recommendation inferred from citation alone. Manual adjudication needed for ambiguous contexts."""
import re, json, pathlib, csv, hashlib, datetime, urllib.parse, urllib.request, concurrent.futures, unicodedata, collections, argparse
from html.parser import HTMLParser
P=pathlib.Path(__file__).resolve().parent
ap=argparse.ArgumentParser(); ap.add_argument('--fetch',action='store_true'); args=ap.parse_args()
data=json.loads((P/'input.json').read_text())
bykey={}
for file in sorted((P/'raw').glob('batch-*.jsonl'))+[P/'raw.jsonl']:
    if not file.exists(): continue
    for l in file.read_text().splitlines():
        try:
            r=json.loads(l); bykey[(r['engine'],r['question_id'],r['run'])]=r
        except (ValueError,KeyError): pass
raw=list(bykey.values())
def norm(s): return ''.join(c for c in unicodedata.normalize('NFKD',s.lower()) if not unicodedata.combining(c))
def host(url): return (urllib.parse.urlsplit(url).hostname or '').lower().removeprefix('www.')
def canonical(url):
    try:
        u=urllib.parse.urlsplit(url); qs=urllib.parse.parse_qsl(u.query,keep_blank_values=True)
        return urllib.parse.urlunsplit((u.scheme,u.netloc,u.path,urllib.parse.urlencode([(k,v) for k,v in qs if not k.startswith('utm_')]),''))
    except Exception: return url
aliases={'gr-ai.ro':r'(?<!\w)gr[.\s-]?ai(?!\w)','digitalspace.ro':r'\bdigital\s*space\b','aiengineoptim.ro':r'\bai\s+engine\s+optim(?:ization)?\b','agentiadecreatie.ro':r'\bagentia\s+de\s+creatie\b','themarkers.ro':r'\bthe\s+markers\b','fujix-optimization.com':r'\bfujix\b','carpathian-marketing-agency.ro':r'\bcarpathian\b','pronetdesign.ro':r'\bpronet(?:\s*design)?\b','ekogroup.ro':r'\beko\s*group\b','salesup.ro':r'\bsales\s*up\b'}
# Ambiguous generic word 'Citabil' is case-sensitive and alone not enough to assert a firm.
def brand_hit(target,text):
    if target['domain']=='citabil.ro': return bool(re.search(r'\bCitabil\b',text))
    return bool(re.search(aliases.get(target['domain'],r'(?<!\w)'+re.escape(norm(target['brand']))+r'(?!\w)'),norm(text)))
def clean_text(s):
    # Domain-label Markdown links are citations, not textual brand mentions.
    s=re.sub(r'\[([^\]]+)\]\(https?://[^)]+\)',lambda m: '' if re.fullmatch(r'(?:www\.)?[\w.-]+\.[a-zA-Z]{2,}', m.group(1).strip()) else m.group(1),s)
    return re.sub(r'https?://[^\s)>]+','',s)
cue=re.compile(r'\b(as recomanda|recomandarea mea|as alege|alegerea mea|optiune buna|potrivit\w*|lista scurta|shortlist|merita|as incepe|as apela|as contacta|alternativa mea|de luat in calcul|as cere oferta)\b')
negative=re.compile(r'\b(nu recomand|nu as recomanda|nu pot recomanda|nu este o recomandare|nu am verificat|nu pot confirma)\b')
def csvwrite(p,rows,fields):
    with p.open('w',encoding='utf-8',newline='') as f:
        w=csv.DictWriter(f,fieldnames=fields,extrasaction='ignore');w.writeheader();w.writerows(rows)
observations=[]; sources=[]; texts={}
for r in raw:
    identity={k:r.get(k) for k in ('engine','question_id','run','stage','status')}
    text=r.get('output_text') or ''; clean=clean_text(text)
    cites=r.get('citations') or []
    if not isinstance(cites,list): cites=[]
    urls=[canonical(c.get('url','')) for c in cites if isinstance(c,dict) and c.get('url')]
    for target in data['targets']:
        td=target['domain']; hits=[ln.strip() for ln in clean.splitlines() if brand_hit(target,ln)]
        own=[u for u in urls if host(u)==td or host(u).endswith('.'+td)]
        state='UNKNOWN' if r.get('status')!='OK' else ('MENTION' if hits else 'CITATION_ONLY' if own else 'NOT_OBSERVED')
        # Candidate only: semantic classification not established by keyword.
        context='\n'.join(hits)
        first_line=next((i+1 for i,ln in enumerate(clean.splitlines()) if brand_hit(target,ln)),None)
        numbered=next((re.match(r'^\s*(\d+)\.',ln).group(1) for ln in hits if re.match(r'^\s*(\d+)\.',ln)),None)
        if hits and cue.search(norm(context)) and not negative.search(norm(context)): state='RECOMMENDATION_CANDIDATE'
        observations.append({**identity,'brand':target['brand'],'domain':td,'state':state,'brand_mention':bool(hits),'own_domain_cited':bool(own),'own_urls':json.dumps(own,ensure_ascii=False),'answer_passages':context,'answer_line':first_line,'numbered_list_position':numbered})
    for c in cites:
        if not isinstance(c,dict) or not c.get('url'): continue
        url=canonical(c['url']); start=c.get('answer_start'); end=c.get('answer_end')
        # Offsets belong to the original API content part. Single-part responses can be matched locally.
        annotated=None
        if isinstance(start,int) and c.get('answer_part')==0 and 0<=start<=len(text):
            prior=text[:start].rfind('\n')
            annotated=text[max(0,prior): min(len(text),end if isinstance(end,int) else start+100)].strip()
        owner=[t['brand'] for t in data['targets'] if host(url)==t['domain'] or host(url).endswith('.'+t['domain'])]
        source_brands=[t['brand'] for t in data['targets'] if annotated and brand_hit(t,clean_text(annotated))]
        sources.append({**identity,'answer_context_brands':'; '.join(source_brands),'url':url,'host':host(url),'title':c.get('title',''),'owner':owner[0] if owner else 'EXTERNAL_OR_OTHER','answer_start':start,'answer_end':end,'answer_context':annotated or ''})
        texts.setdefault(url,[]).append(clean_text(annotated or text))
csvwrite(P/'observations.csv',observations,['engine','question_id','run','stage','status','brand','domain','state','brand_mention','own_domain_cited','own_urls','answer_line','numbered_list_position','answer_passages'])
csvwrite(P/'citations.csv',sources,['engine','question_id','run','stage','status','url','host','title','owner','answer_start','answer_end','answer_context_brands','answer_context'])
# Genuine raw HTML lines are recorded only from the actual response snapshot.
class Blocks(HTMLParser):
    def __init__(self): super().__init__(convert_charrefs=True); self.skip=0; self.block=[]; self.lines=[]
    def handle_starttag(self,tag,attrs):
        if tag in ('script','style','svg','noscript'): self.skip+=1
        if tag in ('p','li','h1','h2','h3','h4','td','article','section','div','br'): self.flush()
    def handle_endtag(self,tag):
        if tag in ('script','style','svg','noscript'): self.skip=max(0,self.skip-1)
        if tag in ('p','li','h1','h2','h3','h4','td','article','section','div'): self.flush()
    def handle_data(self,s):
        if not self.skip and s.strip(): self.block.append((self.getpos(),s.strip()))
    def flush(self):
        if self.block:
            s=' '.join(x[1] for x in self.block)
            if len(s)>35: self.lines.append((self.block[0][0],self.block[-1][0],len(self.lines)+1,s))
            self.block=[]
def words(s): return set(re.findall(r'\b[a-z0-9]{4,}\b',norm(s)))
def fetch(url):
    result={'url':url,'status':'UNKNOWN','retrieved_utc':datetime.datetime.now(datetime.timezone.utc).isoformat()}
    try:
        if urllib.parse.urlsplit(url).scheme not in ('http','https'): return result
        request=urllib.request.Request(url,headers={'User-Agent':'Mozilla/5.0 AiVenture research evidence','Accept':'text/html,text/plain'})
        with urllib.request.urlopen(request,timeout=12) as res:
            result.update(http_status=res.status,final_url=res.url)
            if 'html' not in res.headers.get('Content-Type',''): return {**result,'status':'NON_HTML'}
            content=res.read(3000001)
            if len(content)>3000000: return {**result,'status':'TOO_LARGE'}
            result['sha256_html']=hashlib.sha256(content).hexdigest()
            p=Blocks(); p.feed(content.decode(res.headers.get_content_charset() or 'utf-8',errors='replace'));p.flush()
            entity_evidence=[]
            for target in data['targets']:
                found=[(n,m,b,s) for n,m,b,s in p.lines if brand_hit(target,s)]
                if found:
                    n,m,b,s=max(found,key=lambda z:len(words(z[3]) & words(' '.join(texts.get(url,[])))))
                    entity_evidence.append(dict(brand=target['brand'],line_start=n[0],column_start=n[1],line_end=m[0],block=b,excerpt=' '.join(s.split()[:16])))
            result['entity_evidence']=entity_evidence
            context=' '.join(texts.get(url,[])); tokens=words(context)
            if not tokens: return {**result,'status':'FETCHED_NO_ANNOTATED_CONTEXT'}
            hits=sorted(((len(tokens & words(s))/max(1,len(words(s))),n,m,block,s) for n,m,block,s in p.lines if len(tokens & words(s))>=3),reverse=True)
            if not hits: return {**result,'status':'FETCHED_NO_CANDIDATE'}
            score,n,m,block,s=hits[0]
            result.update(status='CANDIDATE_NOT_CAUSAL',line_start=n[0],column_start=n[1],line_end=m[0],column_end=m[1],text_block_index=block,excerpt=' '.join(s.split()[:18]),overlap=round(score,3))
    except Exception as e: result['error']=str(e)[:200]
    return result
if args.fetch:
    unique=sorted(set(s['url'] for s in sources if s['owner']!='EXTERNAL_OR_OTHER' or s['answer_context_brands']))
    prev={}
    cache=P/'page_evidence_firms.jsonl'
    if cache.exists():
        for l in cache.read_text().splitlines():
            try: d=json.loads(l);prev[d['url']]=d
            except ValueError: pass
    with cache.open('a',encoding='utf-8') as f, concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        for d in ex.map(fetch,[u for u in unique if u not in prev]):
            f.write(json.dumps(d,ensure_ascii=False)+'\n');f.flush()
summary=[]
for engine in ('chatgpt','ai_mode'):
    for stage in ('TOF','MOF','BOF','ALL'):
        rr=[r for r in raw if r['engine']==engine and (stage=='ALL' or r['stage']==stage)]
        valid=sum(r['status']=='OK' for r in rr)
        for t in data['targets']:
            oo=[o for o in observations if o['engine']==engine and (stage=='ALL' or o['stage']==stage) and o['domain']==t['domain'] and o['status']=='OK']
            summary.append(dict(engine=engine,stage=stage,brand=t['brand'],attempts=len(rr),valid=valid,mentions=sum(o['brand_mention'] for o in oo),direct_citations=sum(o['own_domain_cited'] for o in oo),recommendation_candidates=sum(o['state']=='RECOMMENDATION_CANDIDATE' for o in oo)))
csvwrite(P/'summary.csv',summary,['engine','stage','brand','attempts','valid','mentions','direct_citations','recommendation_candidates'])
print(json.dumps({'recorded':len(raw),'statuses':dict(collections.Counter((r['engine']+' '+r['status']) for r in raw)),'citations':len(sources),'unique_urls':len(set(s['url'] for s in sources)),'summary':[s for s in summary if s['stage']=='ALL']},ensure_ascii=False))
