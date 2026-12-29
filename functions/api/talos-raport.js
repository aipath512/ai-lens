/**
 * AiVenture Talos — /api/talos-raport · v1.1.1 · 2026-12-29
 * E-mailul zilnic al lui Talos: ce a găsit azi robotul (studiul AIVENTURE-ROBOT-GOOGLE din geo_probe_runs).
 *
 * POST (fără conținut) → compune raportul NUMAI din datele salvate azi și îl trimite la adresa fixă de mai jos.
 *   Apelantul nu poate alege nici destinatarul, nici textul. Același conținut nu pleacă de două ori; cel mult 4 e-mailuri pe zi.
 * GET → aceleași cifre, fără să trimită nimic.
 * v1.1.0 — Top 10: site-urile citate cel mai des de AI în ultimele 30 de zile, la întrebările fără brand despre furnizori
 *   (robotul + studiile ChatGPT deja măsurate), cu locul aiventure.ro și mișcarea față de topul de ieri.
 * v1.1.1 — topul pornește din 27 dec 2026: t0 (1 dec) ar fi ieșit din fereastră pe 31 dec și ar fi arătat o urcare falsă.
 * Trimiterea: Worker-ul aiventure-email, prin legătura internă EMAIL (wrangler.toml).
 */
const VERSIUNE = '1.1.1';
const STUDIU = 'AIVENTURE-ROBOT-GOOGLE';
const CATRE = 'aipath512@gmail.com';
const MAX_PE_ZI = 4;
const INTREBARI = {
  R1: 'optimizare geo', R2: 'agentie geo romania', R3: 'servicii geo', R4: 'cea mai buna agentie geo din romania',
  R5: 'ce agenție din românia face optimizare pentru chatgpt și google ai overviews (geo)?', R6: 'vizibilitate ai'
};
const LOCURI = { chatgpt: 'ChatGPT', google: 'Google AI Overviews', ai_mode: 'Google AI Mode' };

const ziua = (n) => Date.UTC(Math.floor(n / 10000), Math.floor(n / 100) % 100 - 1, n % 100) / 86400000;
const azi = () => Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Bucharest', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()).replace(/-/g, ''));
const intrebariDeAzi = (run) => { const k = ziua(run) % 3; return [`R${2 * k + 1}`, `R${2 * k + 2}`]; };
const dataRo = (n) => new Intl.DateTimeFormat('ro-RO', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(ziua(n) * 86400000));
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const json = (o, status = 200) => new Response(JSON.stringify(o, null, 2), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
const citeste = (t, implicit) => { try { return JSON.parse(t) ?? implicit; } catch { return implicit; } };
const gazda = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const eAiVenture = (h) => h === 'aiventure.ro' || h.endsWith('.aiventure.ro');

// Un rând din bază → ce s-a văzut. stare: apare | lipseste | fara_firme | fara_raspuns_ai
function interpreteaza(r) {
  const surse = [...new Set(citeste(r.citations, []).map((c) => gazda(c.url)).filter(Boolean))];
  const u = citeste(r.usage, {});
  const o = { run: r.run, surse: surse.filter((h) => !eAiVenture(h) && !/(^|\.)(google|openai)\.com$/.test(h)) };
  if (r.engine === 'google') {
    const loc = (u.organic || []).find((x) => eAiVenture(gazda(x.url)));
    o.loc_google = loc ? loc.position : null;
    o.rezultate_google = (u.organic || []).length;
  }
  const text = r.output_text || '';
  if (r.engine === 'google' && u.ai_overview !== 'present') o.stare = 'fara_raspuns_ai';
  else if (/\bAiVenture\b/.test(text) || /aiventure\.ro/i.test(text) || surse.some(eAiVenture)) o.stare = 'apare';
  else o.stare = o.surse.length ? 'lipseste' : 'fara_firme';
  return o;
}

// ---- Top 10 ----
const TOP_ZILE = 30;
const TOP_START = 20261227;
const TOP_INTREBARI = ['A01', 'A02', 'A03', 'A06', 'A08', 'A09', 'A14', 'R1', 'R2', 'R3', 'R4', 'R5', 'R6']; // cele care cer un furnizor
const TOP_GRUPE = [['ChatGPT', ['chatgpt'], 1], ['AI-ul din Google', ['google', 'ai_mode'], 5]];              // nume, motoare, minimum de răspunsuri
const NU_SUNT_FIRME = /(^|\.)(google|openai|linkedin|facebook|instagram|youtube|tiktok|reddit|medium|wikipedia|clutch|microsoft|bing|schema|github|x|twitter)\.(com|org|co|ro)$/;
const domeniu = (h) => { const p = h.split('.'); return p.slice(p.length > 2 && /^(co|com|org)$/.test(p[p.length - 2]) ? -3 : -2).join('.'); };

function clasament(randuri) {
  const n = {};
  let total = 0;
  for (const r of randuri) {
    const s = new Set(citeste(r.citations, []).map((c) => gazda(c.url)).filter((h) => h && !NU_SUNT_FIRME.test(h)).map(domeniu));
    if (!s.size) continue;   // răspuns care nu a trimis la nicio firmă
    total++;
    for (const h of s) n[h] = (n[h] || 0) + 1;
  }
  const l = Object.entries(n).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return { total, lista: l.map(([site, de]) => ({ loc: 1 + l.filter((v) => v[1] > de).length, site, de })) };
}

async function topuri(env, run) {
  const { results } = await env.AUDITDB.prepare(
    `SELECT CAST(strftime('%Y%m%d', created) AS INTEGER) AS zi, COALESCE(engine, 'chatgpt') AS motor, citations FROM geo_probe_runs
     WHERE status = 'OK' AND mode = 'B' AND study IN ('AIVENTURE-GEO-2026-12', 'AIVENTURE-AMPRENTA-2026-12', '${STUDIU}')
       AND question_id IN (${TOP_INTREBARI.map((q) => `'${q}'`).join(', ')}) AND created >= datetime('now', '-${TOP_ZILE + 3} days')`
  ).all();
  const azi_ = ziua(run);
  return TOP_GRUPE.map(([nume, motoare, minim]) => {
    const pana = (z) => clasament(results.filter((r) => motoare.includes(r.motor) && ziua(r.zi) <= z && ziua(r.zi) > z - TOP_ZILE && r.zi >= TOP_START));
    const acum = pana(azi_), ieri = pana(azi_ - 1);
    if (acum.total < minim) return null;
    const cu = (r) => { const v = ieri.lista.find((q) => q.site === r.site); return { ...r, miscare: !ieri.total ? null : v ? v.loc - r.loc : 'nou' }; };
    const top = acum.lista.filter((r) => r.loc <= 10).slice(0, 12).map(cu);
    const noi = acum.lista.find((r) => r.site === 'aiventure.ro');
    return { nume, de_la: azi_ - TOP_ZILE < ziua(TOP_START) ? TOP_START : null, raspunsuri: acum.total, top, aiventure: noi ? cu(noi) : null };
  }).filter(Boolean);
}
const miscare = (m) => (m === 'nou' ? 'nou' : m > 0 ? `▲ ${m}` : m < 0 ? `▼ ${-m}` : m === 0 ? '=' : '');

async function raport(env) {
  const run = azi(), deAzi = intrebariDeAzi(run);
  const { results } = await env.AUDITDB.prepare(
    "SELECT id, run, engine, question_id, output_text, citations, usage FROM geo_probe_runs WHERE study = ? AND status = 'OK' AND run <= ? ORDER BY run DESC, id DESC LIMIT 400"
  ).bind(STUDIU, run).all();
  const istoric = {};   // loc|întrebare → citiri valide, cea mai nouă prima
  for (const r of results) {
    const k = `${r.engine}|${r.question_id}`, l = (istoric[k] ??= []);
    if (!l.some((x) => x.run === r.run)) l.push(interpreteaza(r));
  }
  // dispărut: 1 = apărea data trecută, azi nu; 2 = lipsește la a doua citire la rând după ce apăruse
  const disparut = (l, prezent, absent) => {
    const v = l.filter((x) => prezent(x) || absent(x));
    if (v[0]?.run !== run || !absent(v[0]) || !v[1]) return 0;
    if (prezent(v[1])) return 1;
    return v[2] && prezent(v[2]) ? 2 : 0;
  };
  const randuri = [];
  for (const q of deAzi) for (const e of Object.keys(LOCURI)) {
    const l = istoric[`${e}|${q}`] || [];
    const c = l[0]?.run === run ? l[0] : null;
    randuri.push({
      intrebare: INTREBARI[q], id: q, loc: LOCURI[e], motor: e, stare: c ? c.stare : 'neverificat', surse: c ? c.surse : [],
      disparut: disparut(l, (x) => x.stare === 'apare', (x) => x.stare === 'lipseste'),
      ...(e === 'google' && c ? { loc_google: c.loc_google, rezultate_google: c.rezultate_google, disparut_google: disparut(l, (x) => x.loc_google != null, (x) => x.rezultate_google > 0 && x.loc_google == null) } : {})
    });
  }
  const numarate = randuri.filter((r) => ['apare', 'lipseste'].includes(r.stare));
  const x = numarate.filter((r) => r.stare === 'apare').length, y = numarate.length;
  const pierderi = randuri.some((r) => r.disparut || r.disparut_google);
  const semn = !y ? 'NESTABILIT' : !x ? 'ZERO' : pierderi ? 'DISPARUT' : x < y ? 'PARTIAL' : 'COMPLET';
  const situatie = Object.keys(INTREBARI).map((q) => {
    const c = Object.keys(LOCURI).map((e) => (istoric[`${e}|${q}`] || [])[0]).filter((v) => v && ['apare', 'lipseste'].includes(v.stare));
    return { id: q, intrebare: INTREBARI[q], stare: !c.length ? 'neverificata' : c.some((v) => v.stare === 'apare') ? 'apare' : 'lipseste' };
  });
  let top = [];
  try { top = await topuri(env, run); } catch (e) { console.error('Talos: topul nu s-a putut calcula', String(e?.message || e)); }   // e-mailul pleacă și fără top
  return { run, stare: semn, apare: x, din: y, randuri, situatie, top, google_configurat: !!env.SERPAPI_KEY, masurat: randuri.some((r) => r.stare !== 'neverificat') };
}

function compune(d) {
  const cifra = `${d.apare} din ${d.din} răspunsuri AI`;
  const cap = {
    ZERO: ['🔴', `ZERO, ${cifra}`, '#c62828', 'Astăzi AiVenture nu apare în niciun răspuns AI verificat.'],
    DISPARUT: ['🟠', `ceva a dispărut, ${cifra}`, '#d9730d', 'AiVenture a dispărut dintr-un loc unde apărea.'],
    PARTIAL: ['⚠️', cifra, '#b7791f', 'AiVenture apare doar în unele răspunsuri.'],
    COMPLET: ['✅', cifra, '#2e7d32', 'AiVenture apare în toate răspunsurile verificate astăzi.'],
    NESTABILIT: ['⚪', 'nu s-a putut stabili', '#5b6b78', d.masurat ? 'Răspunsurile de astăzi nu au trimis la nicio firmă.' : 'Verificarea de astăzi nu a dat niciun rezultat.']
  }[d.stare];
  const spune = (r) => {
    let t = {
      apare: '✅ apare', lipseste: `❌ nu apare. Site-uri citate: ${r.surse.slice(0, 6).join(', ')}`,
      fara_firme: 'nu a trimis la nicio firmă (nu se numără)', fara_raspuns_ai: 'Google nu a afișat răspuns AI (nu se numără)', neverificat: 'neverificat'
    }[r.stare];
    if (r.disparut) t += r.disparut === 2 ? ' · 🟠 DISPĂRUT, confirmat' : ' · 🟠 posibil dispărut';
    return t;
  };
  const linii = [];   // [întrebare, [[loc, text]...]]
  for (const id of [...new Set(d.randuri.map((r) => r.id))]) {
    const rr = d.randuri.filter((r) => r.id === id && (d.google_configurat || r.motor === 'chatgpt'));
    const l = rr.map((r) => [r.loc, spune(r)]);
    const g = rr.find((r) => r.motor === 'google' && 'loc_google' in r);
    if (g) l.push(['Lista Google', (g.loc_google ? `locul ${g.loc_google}` : 'aiventure.ro nu este în rezultatele citite') + (g.disparut_google ? (g.disparut_google === 2 ? ' · 🟠 DISPĂRUT, confirmat' : ' · 🟠 posibil dispărut') : '')]);
    linii.push([INTREBARI[id], l]);
  }
  const s = d.situatie, nr = (t) => s.filter((q) => q.stare === t).length;
  const total = `Cele 6 întrebări, la ultima citire: apare la ${nr('apare')}, lipsește la ${nr('lipseste')}, neverificate sau fără firme ${nr('neverificata')}.`;
  const topTitlu = (t) => `Top 10 în ${t.nume}, ${t.de_la ? `din ${dataRo(t.de_la)}` : `ultimele ${TOP_ZILE} de zile`}`;
  const topFraza = (t) => (t.aiventure ? `AiVenture este pe locul ${t.aiventure.loc}` + (typeof t.aiventure.miscare === 'number' && t.aiventure.miscare ? (t.aiventure.miscare > 0 ? `, a urcat ${t.aiventure.miscare}` : `, a coborât ${-t.aiventure.miscare}`) + ' față de ieri' : '') + '.' : 'AiVenture nu este încă în clasament.') + ` Câte răspunsuri, din ${t.raspunsuri}, au citat fiecare site:`;
  const topRand = (t) => (t.aiventure && !t.top.some((r) => r.site === 'aiventure.ro') ? [...t.top, t.aiventure] : t.top);
  const topText = d.top.flatMap((t) => [topTitlu(t), topFraza(t), ...topRand(t).map((r) => `${r.loc}. ${r.site}: ${r.de} ${miscare(r.miscare)}`.trim()), '']);
  const topHtml = d.top.map((t) => `<p style="margin:22px 0 4px;font-size:18px;font-weight:bold">${esc(topTitlu(t))}</p><p style="margin:0 0 8px">${esc(topFraza(t))}</p><table style="width:100%;border-collapse:collapse;font-size:15px">${topRand(t).map((r) => { const n = r.site === 'aiventure.ro', c = 'padding:7px 6px;border-bottom:1px solid #e3e8ec'; return `<tr${n ? ' style="background:#fff6dd;font-weight:bold"' : ''}><td style="${c};width:28px">${r.loc}</td><td style="${c}">${esc(r.site)}</td><td style="${c};text-align:right">${r.de}</td><td style="${c};text-align:right;width:48px;white-space:nowrap;color:${r.miscare < 0 ? '#c62828' : r.miscare > 0 || r.miscare === 'nou' ? '#2e7d32' : '#5b6b78'}">${miscare(r.miscare)}</td></tr>`; }).join('')}</table>`).join('') + (d.top.length ? '<p style="margin:8px 0 0;color:#5b6b78;font-size:13px">▲ a urcat, ▼ a coborât, = la fel ca ieri. Citat înseamnă folosit ca sursă, nu neapărat recomandat.</p>' : '');
  const nota = d.google_configurat ? '' : 'Google nu este verificat încă: lipsește cheia SerpApi. Scrieți în conversația cu Claude „cont făcut”.';
  const subiect = `${cap[0]} Talos: ${cap[1]}, ${dataRo(d.run)}`;
  const text = [cap[3], '', ...linii.flatMap(([q, l]) => [`„${q}”`, ...l.map(([a, b]) => `- ${a}: ${b}`), '']), total, '', ...topText, nota, '', 'AiVenture Talos · AiVenture S.R.L., București'].filter((v, i, a) => v || a[i - 1]).join('\n');
  const html = `<!doctype html><html lang="ro"><body style="margin:0;padding:16px;background:#f4f6f8;font:16px/1.5 Arial,sans-serif;color:#101820"><div style="max-width:560px;margin:auto;background:#fff;border-radius:12px;padding:24px;border-top:6px solid ${cap[2]}"><p style="margin:0;color:#5b6b78;font-size:14px">AiVenture Talos · ${esc(dataRo(d.run))}</p><p style="margin:6px 0 4px;font-size:22px;font-weight:bold;color:${cap[2]}">${cap[0]} ${esc(d.stare === 'ZERO' ? 'ZERO: ' + cifra : cap[1])}</p><p style="margin:0 0 18px">${esc(cap[3])}</p>${linii.map(([q, l]) => `<div style="margin:0 0 16px;padding:14px;background:#f4f6f8;border-radius:8px"><p style="margin:0 0 8px;font-weight:bold">„${esc(q)}”</p>${l.map(([a, b]) => `<p style="margin:4px 0"><b>${esc(a)}:</b> ${esc(b)}</p>`).join('')}</div>`).join('')}<p>${esc(total)}</p>${topHtml}${nota ? `<p style="margin:18px 0 0;padding:12px;background:#fff6dd;border-radius:8px">${esc(nota)}</p>` : ''}<p style="margin:18px 0 0;color:#5b6b78;font-size:13px">AiVenture S.R.L., București · CUI 51415878</p></div></body></html>`;
  return { subiect, text, html };
}

export async function onRequestGet({ env }) {
  const d = await raport(env);
  return json({ serviciu: 'talos-raport', versiune: VERSIUNE, legatura_email: !!env.EMAIL, ...d });
}

export async function onRequestPost({ env }) {
  if (!env.EMAIL) return json({ ok: false, eroare: 'legătura EMAIL lipsește' }, 503);
  const d = await raport(env), m = compune(d);
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(m.subiect + m.text));
  const amprenta = [...new Uint8Array(b)].map((v) => v.toString(16).padStart(2, '0')).join('');
  const rezumat = { stare: d.stare, apare: d.apare, din: d.din, subiect: m.subiect };
  await env.AUDITDB.prepare('CREATE TABLE IF NOT EXISTS talos_emailuri (id INTEGER PRIMARY KEY AUTOINCREMENT, trimis_la TEXT NOT NULL, run INTEGER NOT NULL, amprenta TEXT NOT NULL, subiect TEXT NOT NULL, UNIQUE (run, amprenta))').run();
  const n = await env.AUDITDB.prepare('SELECT COUNT(*) AS n FROM talos_emailuri WHERE run = ?').bind(d.run).first();
  if ((n?.n || 0) >= MAX_PE_ZI) return json({ ok: false, eroare: 'limita de e-mailuri pe zi', ...rezumat }, 429);
  // rezervă întâi locul, ca două cereri simultane să nu trimită același mesaj
  const ins = await env.AUDITDB.prepare("INSERT OR IGNORE INTO talos_emailuri (trimis_la, run, amprenta, subiect) VALUES (datetime('now'), ?, ?, ?)").bind(d.run, amprenta, m.subiect).run();
  if (!ins.meta?.changes) return json({ ok: true, deja_trimis: true, ...rezumat });
  let r;
  try { r = await env.EMAIL.trimite({ catre: CATRE, ...m, site: 'Talos' }); } catch (e) { r = { ok: false, eroare: String(e?.message || e).slice(0, 200) }; }
  if (!r?.ok) {
    await env.AUDITDB.prepare('DELETE FROM talos_emailuri WHERE run = ? AND amprenta = ?').bind(d.run, amprenta).run();
    return json({ ok: false, eroare: r?.eroare || 'trimitere eșuată', ...rezumat });
  }
  return json({ ok: true, id: r.id, ...rezumat });
}
