/**
 * AI LENS™ — verificare rapidă pentru auditul gratuit aiventure.ro/audit/ · /api/lens-quick
 * v1.1 · 2026-11-30 — o reîncercare la supraîncărcare temporară a unui motor (ex. Gemini „high demand”).
 * v1.0 · 2026-11-30
 *
 * POST { url }  →  flux NDJSON, câte o linie pe eveniment:
 *   {type:'start', domeniu, cached}
 *   {type:'motor', motor, status:'PASS'|'NOT_MEASURED', model, mod, rezultat|eroare}
 *   {type:'end', status}
 * GET ?domeniu=firma.ro  →  rezultatul păstrat azi (folosit de /api/audit-raport pentru emailul raportului).
 *
 * Ce face: citește pagina principală a site-ului și întreabă, în paralel, ChatGPT, Claude, Gemini și Perplexity:
 *   A) ce știu singuri despre firma de pe domeniu (Perplexity caută pe web; ceilalți răspund din cunoștințele modelului);
 *   B) ce înțeleg din pagina principală și ce informații lipsesc unui client.
 * Cost protejat (baza D1 aiventure-wao, legătura AUDITDB):
 *   - același domeniu, aceeași zi → se returnează rezultatul păstrat, fără apeluri noi;
 *   - cel mult 3 domenii noi pe zi de la același vizitator; cel mult 100 de analize noi pe zi în total.
 * Apelabil din browser doar de pe aiventure.ro (CORS).
 */

const MOTOARE = ['ChatGPT', 'Claude', 'Gemini', 'Perplexity'];
const LIMITA_VIZITATOR_ZI = 3;
const LIMITA_TOTAL_ZI = 100;
const TIMEOUT_PAGINA = 12000;
const TIMEOUT_MOTOR = 45000;
const TEXT_MAX = 12000;
const ORIGINI = ['https://aiventure.ro', 'https://www.aiventure.ro'];

const enc = new TextEncoder();
function cors(request) {
  const o = request.headers.get('Origin') || '';
  return ORIGINI.includes(o) || /^https:\/\/[a-z0-9-]+\.aiventure-k5w\.pages\.dev$/.test(o) || o === 'https://aiventure-k5w.pages.dev'
    ? { 'Access-Control-Allow-Origin': o, 'Vary': 'Origin' } : {};
}
const json = (request, o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors(request) } });

export function onRequestOptions({ request }) {
  return new Response(null, { status: 204, headers: { ...cors(request), 'Access-Control-Allow-Methods': 'POST, GET, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400' } });
}

function domeniuDin(v) {
  try {
    v = String(v || '').trim();
    if (!/^https?:\/\//i.test(v)) v = 'https://' + v;
    const u = new URL(v);
    const h = u.hostname.toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
    if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || (u.port && !['80', '443'].includes(u.port))) return null;
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(h) || /(^|\.)(localhost|local|internal|test|invalid|onion)$/.test(h)) return null;
    return h;
  } catch { return null; }
}

async function sha256(t) {
  const b = await crypto.subtle.digest('SHA-256', enc.encode(t));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
}

export async function onRequestGet({ request, env }) {
  const d = domeniuDin(new URL(request.url).searchParams.get('domeniu'));
  if (!d || !env.AUDITDB) return json(request, { eroare: 'Domeniu invalid.' }, 400);
  const zi = new Date().toISOString().slice(0, 10);
  const r = await env.AUDITDB.prepare('SELECT rezultat, creat_la FROM audit_ai WHERE domeniu = ? AND zi = ?').bind(d, zi).first();
  if (!r) return json(request, { eroare: 'Nu există o analiză de azi pentru acest domeniu.' }, 404);
  return json(request, { domeniu: d, creat_la: r.creat_la, motoare: JSON.parse(r.rezultat) });
}

export async function onRequestPost({ request, env }) {
  let b; try { b = await request.json(); } catch { return json(request, { eroare: 'Cerere invalidă.' }, 400); }
  const domeniu = domeniuDin(b?.url);
  if (!domeniu) return json(request, { eroare: 'Scrieți adresa site-ului, de exemplu firma.ro.' }, 400);
  if (!env.AUDITDB) return json(request, { eroare: 'Serviciul nu este disponibil momentan.' }, 503);

  const zi = new Date().toISOString().slice(0, 10);
  const pastrat = await env.AUDITDB.prepare('SELECT rezultat FROM audit_ai WHERE domeniu = ? AND zi = ?').bind(domeniu, zi).first();

  if (!pastrat) {
    const ip = request.headers.get('cf-connecting-ip') || '0';
    const cheieVizitator = 'v|' + (await sha256('lens-quick|' + zi + '|' + ip)).slice(0, 32);
    const cheieTotal = 't|' + zi;
    await env.AUDITDB.prepare('DELETE FROM audit_limita WHERE zi < ?').bind(zi).run();
    const v = await env.AUDITDB.prepare('SELECT numar FROM audit_limita WHERE cheie = ?').bind(cheieVizitator).first();
    if (v && v.numar >= LIMITA_VIZITATOR_ZI) return json(request, { eroare: 'Ați verificat deja 3 site-uri azi. Reveniți mâine sau scrieți-ne pe WhatsApp: +40 737 123 540.' }, 429);
    const t = await env.AUDITDB.prepare('SELECT numar FROM audit_limita WHERE cheie = ?').bind(cheieTotal).first();
    if (t && t.numar >= LIMITA_TOTAL_ZI) return json(request, { eroare: 'Am atins limita de verificări gratuite de azi. Reveniți mâine sau scrieți-ne pe WhatsApp: +40 737 123 540.' }, 429);
    const inc = 'INSERT INTO audit_limita (cheie, zi, numar) VALUES (?, ?, 1) ON CONFLICT(cheie) DO UPDATE SET numar = numar + 1';
    await env.AUDITDB.batch([env.AUDITDB.prepare(inc).bind(cheieVizitator, zi), env.AUDITDB.prepare(inc).bind(cheieTotal, zi)]);
  }

  const stream = new ReadableStream({
    async start(controller) {
      const send = o => { try { controller.enqueue(enc.encode(JSON.stringify(o) + '\n')); } catch {} };
      try {
        if (pastrat) {
          send({ type: 'start', domeniu, cached: true });
          for (const m of JSON.parse(pastrat.rezultat)) send({ type: 'motor', ...m });
          send({ type: 'end', status: 'COMPLETE', cached: true });
          return;
        }
        send({ type: 'start', domeniu, cached: false, motoare: MOTOARE });
        const pagina = await citestePagina(domeniu);
        const rezultate = await Promise.all(MOTOARE.map(async motor => {
          const caller = { ChatGPT: callOpenAI, Claude: callClaude, Gemini: callGemini, Perplexity: callPerplexity }[motor];
          const mod = motor === 'Perplexity' ? 'cu căutare pe web' : 'din cunoștințele modelului';
          let ev;
          try {
            let r;
            try { r = await cuTimeout(() => caller(env, prompt(motor, domeniu, pagina)), motor); }
            catch (e1) {
              // O singură reîncercare, doar pentru supraîncărcare temporară (nu pentru credit epuizat).
              if (!/high demand|overloaded|try again|503|429|timp depășit/i.test(String(e1?.message || e1)) || /quota|credit/i.test(String(e1?.message || e1))) throw e1;
              await new Promise(z => setTimeout(z, 3000));
              r = await cuTimeout(() => caller(env, prompt(motor, domeniu, pagina)), motor, 30000);
            }
            const j = parseJson(r.text);
            if (!j) throw new Error('Răspuns în format neașteptat');
            ev = { motor, status: 'PASS', model: r.model, mod, rezultat: curata(j) };
          } catch (e) {
            ev = { motor, status: 'NOT_MEASURED', model: '', mod, eroare: String(e?.message || e).slice(0, 160) };
          }
          send({ type: 'motor', ...ev });
          return ev;
        }));
        if (rezultate.some(r => r.status === 'PASS')) {
          await env.AUDITDB.prepare('INSERT OR REPLACE INTO audit_ai (domeniu, zi, creat_la, rezultat) VALUES (?, ?, ?, ?)')
            .bind(domeniu, zi, new Date().toISOString(), JSON.stringify(rezultate)).run();
        }
        send({ type: 'end', status: 'COMPLETE', pagina_citita: !!pagina.text });
      } catch (e) {
        send({ type: 'end', status: 'FAIL', eroare: String(e?.message || e).slice(0, 160) });
      } finally { try { controller.close(); } catch {} }
    }
  });
  return new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...cors(request) } });
}

function stripHtml(raw) {
  return String(raw || '').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();
}
async function citestePagina(domeniu) {
  for (const u of ['https://' + domeniu + '/', 'https://www.' + domeniu + '/']) {
    const ac = new AbortController(); const t = setTimeout(() => ac.abort(), TIMEOUT_PAGINA);
    try {
      const r = await fetch(u, { redirect: 'follow', signal: ac.signal, headers: { 'User-Agent': 'AiVenture-AI-LENS/6.1 (+https://ai-lens.eu)', 'Accept': 'text/html,application/xhtml+xml' } });
      const raw = await r.text();
      const title = (raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '';
      if (r.ok) return { url: r.url, title: stripHtml(title).slice(0, 180), text: stripHtml(raw).slice(0, TEXT_MAX) };
    } catch {} finally { clearTimeout(t); }
  }
  return { url: 'https://' + domeniu + '/', title: '', text: '' };
}

function prompt(motor, domeniu, pagina) {
  return `Ești ${motor}. Un client potențial te întreabă despre firma de pe site-ul ${domeniu}. Răspunde DOAR în limba română.

PARTEA A — FĂRĂ să folosești textul de la partea B: ce știi tu${motor === 'Perplexity' ? ' (poți căuta pe web)' : ''} despre această firmă? Dacă nu o cunoști, spune clar asta. Nu inventa.

PARTEA B — Citește textul paginii principale de mai jos și spune ce poate înțelege un client: cine e firma, ce oferă, unde, cum o contactează. Apoi spune ce informații i-ar lipsi unui client ca să aleagă firma (de exemplu prețuri, zonă, program, dovezi, termene).

TEXTUL PAGINII PRINCIPALE (${pagina.url}, titlu: ${pagina.title || '—'}):
${pagina.text || '(pagina nu a putut fi citită)'}

Răspunde STRICT cu JSON, fără alt text:
{
 "te_cunoaste": "DA" | "PARTIAL" | "NU",
 "raspuns_fara_site": "max 60 de cuvinte: ce i-ai spune clientului din ce știi tu, sau că nu cunoști firma",
 "ce_intelege_din_site": "max 60 de cuvinte: cine e firma și ce oferă, după pagina principală",
 "servicii": ["max 6 servicii identificate pe pagină"],
 "locatie": "orașul/zona, sau gol dacă lipsește",
 "contact": "telefon/email/formular găsit, sau gol dacă lipsește",
 "lipseste": ["max 5 informații care îi lipsesc clientului"],
 "ar_recomanda": "DA" | "POATE" | "NU",
 "de_ce": "max 30 de cuvinte"
}`;
}

function curata(j) {
  const s = (v, n) => String(v ?? '').trim().slice(0, n);
  const a = (v, n, m) => (Array.isArray(v) ? v : []).map(x => s(x, m)).filter(Boolean).slice(0, n);
  const e = (v, ok, d) => ok.includes(String(v).toUpperCase()) ? String(v).toUpperCase() : d;
  return {
    te_cunoaste: e(j.te_cunoaste, ['DA', 'PARTIAL', 'NU'], 'NU'),
    raspuns_fara_site: s(j.raspuns_fara_site, 500),
    ce_intelege_din_site: s(j.ce_intelege_din_site, 500),
    servicii: a(j.servicii, 6, 120),
    locatie: s(j.locatie, 120),
    contact: s(j.contact, 160),
    lipseste: a(j.lipseste, 5, 160),
    ar_recomanda: e(j.ar_recomanda, ['DA', 'POATE', 'NU'], 'POATE'),
    de_ce: s(j.de_ce, 300)
  };
}

function parseJson(raw) {
  const s = String(raw || '').trim().replace(/^```json\s*/i, '').replace(/```$/, '').trim();
  try { return JSON.parse(s); } catch {}
  const x = s.indexOf('{'), y = s.lastIndexOf('}');
  if (x >= 0 && y > x) { try { return JSON.parse(s.slice(x, y + 1)); } catch {} }
  return null;
}
function cuTimeout(factory, label, ms = TIMEOUT_MOTOR) {
  return new Promise((res, rej) => {
    let gata = false;
    const t = setTimeout(() => { if (!gata) { gata = true; rej(new Error(`${label}: timp depășit`)); } }, ms);
    Promise.resolve().then(factory).then(v => { if (!gata) { gata = true; clearTimeout(t); res(v); } }).catch(e => { if (!gata) { gata = true; clearTimeout(t); rej(e); } });
  });
}
async function fetchT(url, options, ms = TIMEOUT_MOTOR) {
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), ms);
  try { return await fetch(url, { ...options, signal: ac.signal }); } finally { clearTimeout(t); }
}

// Aceleași chei și modele ca /api/lens-run (variabilele proiectului AI LENS).
async function callOpenAI(env, p) {
  if (!env.OPENAI_API_KEY) throw new Error('cheie OpenAI lipsă');
  const model = env.OPENAI_MODEL || 'gpt-5.6-luna';
  const r = await fetchT('https://api.openai.com/v1/responses', { method: 'POST', headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model, input: p, text: { format: { type: 'json_object' } } }) });
  const j = await r.json(); if (!r.ok) throw new Error(j.error?.message || `OpenAI HTTP ${r.status}`);
  return { model, text: j.output_text || j.output?.flatMap(o => o.content || []).map(c => c.text || '').join('\n') || '' };
}
async function callClaude(env, p) {
  if (!env.ANTHROPIC_API_KEY) throw new Error('cheie Anthropic lipsă');
  const model = env.ANTHROPIC_MODEL || 'claude-sonnet-5';
  const r = await fetchT('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'Content-Type': 'application/json' }, body: JSON.stringify({ model, max_tokens: 1500, messages: [{ role: 'user', content: p }] }) });
  const j = await r.json(); if (!r.ok) throw new Error(j.error?.message || `Anthropic HTTP ${r.status}`);
  return { model, text: (j.content || []).filter(x => x.type === 'text').map(x => x.text).join('\n') };
}
let geminiModel = null;
async function modelGemini(env) {
  if (env.GEMINI_MODEL) return env.GEMINI_MODEL;
  if (geminiModel) return geminiModel;
  const r = await fetchT('https://generativelanguage.googleapis.com/v1beta/models', { headers: { 'x-goog-api-key': env.GEMINI_API_KEY } });
  const j = await r.json(); if (!r.ok) throw new Error(j.error?.message || `Gemini HTTP ${r.status}`);
  const n = (j.models || []).filter(m => (m.supportedGenerationMethods || []).includes('generateContent')).map(m => String(m.name || '').replace(/^models\//, ''));
  geminiModel = ['gemini-3.7-flash', 'gemini-3.5-flash', 'gemini-3-flash', 'gemini-2.5-flash'].find(x => n.includes(x)) || n.find(x => /flash/i.test(x)) || n[0];
  if (!geminiModel) throw new Error('niciun model Gemini disponibil');
  return geminiModel;
}
async function callGemini(env, p) {
  if (!env.GEMINI_API_KEY) throw new Error('cheie Gemini lipsă');
  const model = await modelGemini(env);
  const r = await fetchT(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, { method: 'POST', headers: { 'x-goog-api-key': env.GEMINI_API_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ contents: [{ parts: [{ text: p }] }], generationConfig: { responseMimeType: 'application/json' } }) });
  const j = await r.json(); if (!r.ok) throw new Error(j.error?.message || `Gemini HTTP ${r.status}`);
  return { model, text: j.candidates?.[0]?.content?.parts?.map(x => x.text || '').join('\n') || '' };
}
async function callPerplexity(env, p) {
  if (!env.PERPLEXITY_API_KEY) throw new Error('cheie Perplexity lipsă');
  const model = env.PERPLEXITY_MODEL || 'sonar-pro';
  const r = await fetchT('https://api.perplexity.ai/chat/completions', { method: 'POST', headers: { Authorization: `Bearer ${env.PERPLEXITY_API_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model, messages: [{ role: 'user', content: p }] }) });
  const j = await r.json(); if (!r.ok) throw new Error(j.error?.message || `Perplexity HTTP ${r.status}`);
  return { model, text: j.choices?.[0]?.message?.content || '' };
}
