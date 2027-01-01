#!/usr/bin/env python3
"""Independent site-side evidence, not a reconstruction of sources used by AI."""
import json,re,hashlib,urllib.request,urllib.parse,datetime,unicodedata,pathlib,concurrent.futures,csv,collections
from html.parser import HTMLParser
P=pathlib.Path(__file__).resolve().parent
data=json.loads((P/'input.json').read_text()); targets=json.loads((P/'target_urls.json').read_text())
def norm(s):return ''.join(c for c in unicodedata.normalize('NFKD',s.lower()) if not unicodedata.combining(c))
stop=set('care este sunt pentru prin despre firma firme site siteul poate pot cum cand unde daca mult multe asta acestea ce ofera face foloseste folosim acest aceste intre cat'.split())
def tok(s):return {w for w in re.findall(r'\b[a-z0-9]{3,}\b',norm(s)) if w not in stop}
class Parser(HTMLParser):
 def __init__(self):super().__init__(convert_charrefs=True);self.skip=0;self.block=[];self.blocks=[];self.links=[]
 def flush(self):
  if self.block:
   s=' '.join(k[1] for k in self.block)
   if len(s)>24:self.blocks.append({'line':self.block[0][0][0],'column':self.block[0][0][1],'block':len(self.blocks)+1,'text':s})
   self.block=[]
 def handle_starttag(self,t,a):
  if t in ('style','script','svg','noscript'):self.skip+=1
  if t in ('p','h1','h2','h3','h4','li','div','section','br'):self.flush()
  if t=='a' and not self.skip:
   href=dict(a).get('href')
   if href:self.links.append(href)
 def handle_endtag(self,t):
  if t in ('style','script','svg','noscript'):self.skip=max(0,self.skip-1)
  if t in ('p','h1','h2','h3','h4','li','div','section'):self.flush()
 def handle_data(self,d):
  if not self.skip and d.strip():self.block.append((self.getpos(),d.strip()))
def get(u):
 meta={'url':u,'timestamp':datetime.datetime.now(datetime.timezone.utc).isoformat(),'status':'UNKNOWN'}
 try:
  r=urllib.request.urlopen(urllib.request.Request(u,headers={'User-Agent':'Mozilla/5.0 AiVenture research evidence'}),timeout=15)
  with r:
   h=r.read(3_000_001)
   meta.update(http_status=r.status,final_url=r.url,sha256=hashlib.sha256(h).hexdigest())
   if len(h)>3_000_000 or 'html' not in r.headers.get('Content-Type',''):return meta,None
   p=Parser();p.feed(h.decode(r.headers.get_content_charset() or 'utf-8',errors='replace'));p.flush();meta['status']='OK';return meta,p
 except Exception as e:meta['error']=str(e)[:200]
 return meta,None
def site(t):
 domain=t['domain']; homepage='https://'+domain+'/'; meta,parser=get(homepage);pages=[(meta,parser)]
 links=[]
 if parser:
  for href in parser.links:
   u=urllib.parse.urljoin(meta.get('final_url',homepage),href); p=urllib.parse.urlsplit(u)
   if p.hostname and p.hostname.lower().removeprefix('www.')==domain and re.search(r'geo|aeo|chatgpt|vizibilitate-ai|ai-seo|optimizare-ai|generative-engine',p.path,re.I):
    u=urllib.parse.urlunsplit((p.scheme,p.netloc,p.path,'',''))
    if u not in links and u!=homepage:links.append(u)
 for u in list(dict.fromkeys(t['prior_urls']+links))[:4]:
  if u!=homepage:pages.append(get(u))
 pool=[]
 for m,p in pages:
  if p:
   for b in p.blocks:pool.append((m,b,tok(b['text'])))
 rows=[]
 for q in data['questions']:
  words=tok(q['question']);best=None;score=0
  for m,b,bt in pool:
   n=len(words&bt); value=n/max(1,len(words))
   if n>=2 and value>score:best=(m,b,n);score=value
  row={'brand':t['brand'],'domain':domain,'question_id':q['id'],'stage':q['stage'],'status':'NO_CANDIDATE_IN_FETCHED_PAGES' if pool else 'UNKNOWN_NOT_FETCHED','pages_tested':len(pages),'pages_accessible':sum(bool(p) for m,p in pages)}
  if best:
   m,b,n=best;row.update(status='LEXICAL_CANDIDATE_NOT_AI_CITATION',url=m['final_url'],html_sha256=m['sha256'],line=b['line'],column=b['column'],block=b['block'],matched_terms=n,excerpt=' '.join(b['text'].split()[:16]))
  rows.append(row)
 return {'target':t,'pages':[m for m,p in pages],'observations':rows}
with (P/'site_evidence.jsonl').open('w',encoding='utf-8') as f, concurrent.futures.ThreadPoolExecutor(5) as pool:
 for row in pool.map(site,targets):
  f.write(json.dumps(row,ensure_ascii=False)+'\n');f.flush();print(row['target']['brand'],len(row['pages']),collections.Counter(r['status'] for r in row['observations']),flush=True)
