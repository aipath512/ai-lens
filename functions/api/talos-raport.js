/**
 * AiVenture Talos — /api/talos-raport · v1.3.0 · 2026-12-30
 * E-mailul zilnic al lui Talos: ce a găsit azi robotul (studiul AIVENTURE-ROBOT-GOOGLE din geo_probe_runs).
 *
 * POST (fără conținut) → compune raportul NUMAI din datele salvate azi și îl trimite la adresa fixă de mai jos.
 *   Apelantul nu poate alege nici destinatarul, nici textul. Același conținut nu pleacă de două ori; cel mult 4 e-mailuri pe zi.
 * GET → aceleași cifre, fără să trimită nimic.
 * v1.1.0 — Top 10: site-urile citate cel mai des de AI în ultimele 30 de zile, la întrebările fără brand despre furnizori
 *   (robotul + studiile ChatGPT deja măsurate), cu locul aiventure.ro și mișcarea față de topul de ieri.
 * v1.1.1 — topul pornește din 27 dec 2026: t0 (1 dec) ar fi ieșit din fereastră pe 31 dec și ar fi arătat o urcare falsă.
 * v1.2.0 — topul se calculează numai din măsurători complete: aceleași 15 întrebări, câte 3 răspunsuri, deci fiecare întrebare cântărește egal.
 *   Mișcarea se socotește față de măsurătoarea completă anterioară, nu față de „ieri”. Înainte, două întrebări repetate de 13 ori trăgeau topul.
 *   Nou: câmpul `alerte` (a apărut, a dispărut, depășit), citit de botul Telegram aiventure-telegram-control.
 * v1.3.0 — „citat ca sursă” (link în răspuns) și „numit în răspuns” (numele în text, fără linkuri) se arată separat, plus pagina aiventure.ro exact citată.
 *   Clasamentul, stările și alertele se calculează ca înainte. Numai din răspunsurile deja salvate, fără apeluri AI.
 * Trimiterea: Worker-ul aiventure-email, prin legătura internă EMAIL (wrangler.toml).
 */
const VERSIUNE = '1.3.0';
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

// „Numit”: numele apare în text după ce scoatem linkurile. Comparăm fără spații, liniuțe și diacritice.
const NUME = { 'tgw.ro': ['tgw', 'targetweb'], 'targetweb.ro': ['targetweb', 'tgw'], 'geoagency.net': ['geoagency'] };
const simplu = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');
const faraLinkuri = (t) => String(t || '').replace(/\(?\[[^\]]*\]\(https?:[^)]*\)\)?/g, ' ').replace(/https?:\/\/\S+/g, ' ');
const eNumit = (site, text) => (NUME[site] || [simplu(site.split('.')[0])]).some((n) => simplu(text).includes(n));
const pagina = (u) => { try { return new URL(u).pathname; } catch { return ''; } };
const paginiAiVenture = (citations) => [...new Set(citations.filter((c) => eAiVenture(gazda(c.url))).map((c) => pagina(c.url)))];

// Un rând din bază → ce s-a văzut. stare: apare | lipseste | fara_firme | fara_raspuns_ai
function interpreteaza(r) {
  const surse = [...new Set(citeste(r.citations, []).map((c) => gazda(c.url)).filter(Boolean))];
  const u = citeste(r.usage, {}), pagini = paginiAiVenture(citeste(r.citations, []));
  const o = { run: r.run, surse: surse.filter((h) => !eAiVenture(h) && !/(^|\.)(google|openai)\.com$/.test(h)), citat: pagini.length > 0, numit: eNumit('aiventure.ro', faraLinkuri(r.output_text)), pagini };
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
const TOP_STUDIU = 'AIVENTURE-GEO-2026-12';
const TOP_INTREBARI = Array.from({ length: 15 }, (_, i) => `A${String(i + 1).padStart(2, '0')}`); // întrebările vizate, înghețate la 1 dec 2026
const TOP_RULARI = 3;
const TOP_MOTOARE = { chatgpt: 'ChatGPT', perplexity: 'Perplexity', gemini: 'Gemini', claude: 'Claude' };
const TOP_ALERTE_DUPA = 20261227; // măsurătorile până la această dată sunt deja cunoscute: nu dau alertă
const NU_SUNT_FIRME = /(^|\.)(google|openai|linkedin|facebook|instagram|youtube|tiktok|reddit|medium|wikipedia|clutch|microsoft|bing|schema|github|x|twitter)\.(com|org|co|ro)$/;
const domeniu = (h) => { const p = h.split('.'); return p.slice(p.length > 2 && /^(co|com|org)$/.test(p[p.length - 2]) ? -3 : -2).join('.'); };

const locul = (c) => { const h = gazda(c.url); return /(^|\.)vertexaisearch\.cloud\.google\.com$/.test(h) ? String(c.domain || c.title || '').toLowerCase().replace(/^www\./, '') : h; }; // Gemini dă linkuri intermediare

// Paginile aiventure.ro citate și în câte răspunsuri apare fiecare
function paginiCitate(randuri) {
  const n = {};
  for (const r of randuri) for (const p of paginiAiVenture(citeste(r.citations, []))) n[p] = (n[p] || 0) + 1;
  return Object.entries(n).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([pag, de]) => ({ pagina: pag, de }));
}

function clasament(randuri) {
  const n = {}, texte = randuri.map((r) => faraLinkuri(r.output_text));
  for (const r of randuri) for (const h of new Set(citeste(r.citations, []).map(locul).filter((h) => /^[^\s/]+\.[a-z]{2,}$/.test(h) && !NU_SUNT_FIRME.test(h)).map(domeniu))) n[h] = (n[h] || 0) + 1;
  const l = Object.entries(n).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return l.map(([site, de]) => ({ loc: 1 + l.filter((v) => v[1] > de).length, site, de, numit: texte.filter((t) => eNumit(site, t)).length }));
}

// Rândurile unui motor, în ordinea timpului → măsurătorile complete. O pauză de peste 2 zile începe o măsurătoare nouă.
function masuratori(randuri) {
  const grupe = [];
  for (const r of randuri) {
    const g = grupe[grupe.length - 1];
    if (!g || ziua(r.zi) - ziua(g[g.length - 1].zi) > 2) grupe.push([r]); else g.push(r);
  }
  return grupe.map((g) => {
    const alese = TOP_INTREBARI.map((q) => g.filter((r) => r.question_id === q).slice(-TOP_RULARI));
    return alese.every((x) => x.length === TOP_RULARI) ? { zi: g[g.length - 1].zi, lista: clasament(alese.flat()), pagini: paginiCitate(alese.flat()) } : null;
  }).filter(Boolean);
}

async function topuri(env) {
  const { results } = await env.AUDITDB.prepare(
    `SELECT CAST(strftime('%Y%m%d', created) AS INTEGER) AS zi, COALESCE(engine, 'chatgpt') AS motor, question_id, citations, output_text FROM geo_probe_runs
     WHERE study = ? AND status = 'OK' AND mode = 'B' AND question_id LIKE 'A%' ORDER BY id`
  ).bind(TOP_STUDIU).all();
  return Object.entries(TOP_MOTOARE).map(([motor, nume]) => {
    const m = masuratori(results.filter((r) => r.motor === motor)), acum = m[m.length - 1], inainte = m[m.length - 2];
    if (!acum) return null;
    const cu = (r) => { const v = inainte?.lista.find((q) => q.site === r.site); return { ...r, inainte: inainte ? v?.de || 0 : null, miscare: !inainte ? null : v ? v.loc - r.loc : 'nou' }; };
    const noi = acum.lista.find((r) => r.site === 'aiventure.ro'), noiInainte = inainte?.lista.find((r) => r.site === 'aiventure.ro');
    const depasit_de = noi && noiInainte ? acum.lista.filter((r) => r.loc < noi.loc && !(inainte.lista.find((q) => q.site === r.site)?.loc < noiInainte.loc)).map((r) => r.site) : [];
    return { nume, motor, masurat: acum.zi, fata_de: inainte ? inainte.zi : null, intrebari: TOP_INTREBARI.length, raspunsuri: TOP_INTREBARI.length * TOP_RULARI, top: acum.lista.filter((r) => r.loc <= 10).slice(0, 12).map(cu), aiventure: noi ? cu(noi) : null, pagini_aiventure: acum.pagini, depasit_de };
  }).filter(Boolean);
}

// Ce merită un mesaj pe telefon: numai schimbările. `cheie` este unică, ca botul să nu trimită același lucru de două ori.
function alerteDin(run, randuri, top) {
  const a = [];
  for (const r of randuri) {
    const pune = (fel, semn, ce, unde) => a.push({ cheie: `${run}|${r.motor}|${r.id}|${fel}`, text: `${semn} Talos: ${ce} ${unde}.\n„${r.intrebare}”` + (fel.startsWith('disparut') && r.surse.length ? `\nApar în schimb: ${r.surse.slice(0, 4).join(', ')}` : '') });
    if (r.disparut) pune(`disparut${r.disparut}`, '🔴', r.disparut === 2 ? 'ați dispărut (confirmat la a doua verificare) din' : 'este posibil să fi dispărut din', r.loc);
    if (r.disparut_google) pune(`disparut_google${r.disparut_google}`, '🔴', r.disparut_google === 2 ? 'ați dispărut (confirmat la a doua verificare) din' : 'este posibil să fi dispărut din', 'lista Google');
    if (r.aparut) pune('aparut', '🟢', 'ați apărut în', r.loc);
    if (r.aparut_google) pune('aparut_google', '🟢', 'ați apărut în', 'lista Google');
  }
  for (const t of top) {
    if (t.masurat <= TOP_ALERTE_DUPA || !t.fata_de) continue;
    const m = t.aiventure?.miscare;
    if (t.aiventure && !(typeof m === 'number' && m !== 0)) continue;
    a.push({ cheie: `top|${t.motor}|${t.masurat}`, text: !t.aiventure ? `🔴 Talos: AiVenture nu mai este în clasamentul ${t.nume}.` : `${m > 0 ? '🟢' : '🔴'} Talos: în ${t.nume} ați ${m > 0 ? 'urcat' : 'coborât'} pe locul ${t.aiventure.loc}, față de ${dataRo(t.fata_de)}.` + (t.depasit_de.length ? `\nV-au depășit: ${t.depasit_de.slice(0, 4).join(', ')}` : '') });
  }
  return a;
}
const miscare = (r) => (r.inainte == null ? '' : r.de > r.inainte ? `▲ de la ${r.inainte}` : r.de < r.inainte ? `▼ de la ${r.inainte}` : '=');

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
  // a apărut: azi apare, la citirea valabilă dinainte lipsea
  const aparut = (l, prezent, absent) => { const v = l.filter((x) => prezent(x) || absent(x)); return v[0]?.run === run && prezent(v[0]) && !!v[1] && absent(v[1]); };
  const randuri = [];
  for (const q of deAzi) for (const e of Object.keys(LOCURI)) {
    const l = istoric[`${e}|${q}`] || [];
    const c = l[0]?.run === run ? l[0] : null;
    randuri.push({
      intrebare: INTREBARI[q], id: q, loc: LOCURI[e], motor: e, stare: c ? c.stare : 'neverificat', surse: c ? c.surse : [], citat: c ? c.citat : null, numit: c ? c.numit : null, pagini: c ? c.pagini : [],
      disparut: disparut(l, (x) => x.stare === 'apare', (x) => x.stare === 'lipseste'),
      aparut: aparut(l, (x) => x.stare === 'apare', (x) => x.stare === 'lipseste'),
      ...(e === 'google' && c ? { loc_google: c.loc_google, rezultate_google: c.rezultate_google, disparut_google: disparut(l, (x) => x.loc_google != null, (x) => x.rezultate_google > 0 && x.loc_google == null), aparut_google: aparut(l, (x) => x.loc_google != null, (x) => x.rezultate_google > 0 && x.loc_google == null) } : {})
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
  try { top = await topuri(env); } catch (e) { console.error('Talos: topul nu s-a putut calcula', String(e?.message || e)); }   // e-mailul pleacă și fără top
  return { run, stare: semn, apare: x, din: y, randuri, situatie, top, alerte: alerteDin(run, randuri, top), google_configurat: !!env.SERPAPI_KEY, masurat: randuri.some((r) => r.stare !== 'neverificat') };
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
      apare: `✅ apare. Citat ca sursă: ${r.citat ? 'da' : 'nu'}. Numit în răspuns: ${r.numit ? 'da' : 'nu'}.` + (r.pagini.length ? ` Pagina citată: ${r.pagini.map((p) => 'aiventure.ro' + p).join(', ')}` : ''), lipseste: `❌ nu apare. Site-uri citate: ${r.surse.slice(0, 6).join(', ')}`,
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
  const topTitlu = (t) => `Top 10 în ${t.nume}, măsurat la ${dataRo(t.masurat)}`;
  const topFraza = (t) => (t.aiventure ? `AiVenture este pe locul ${t.aiventure.loc}` + (t.aiventure.inainte != null ? `: ${t.aiventure.de} răspunsuri, față de ${t.aiventure.inainte} la ${dataRo(t.fata_de)}` : '') + '.' : 'AiVenture nu este încă în clasament.') + ` Câte răspunsuri, din ${t.raspunsuri} (${t.intrebari} întrebări, de câte ${TOP_RULARI} ori), au citat fiecare site ca sursă și câte îl numesc în text:`;
  const topRand = (t) => (t.aiventure && !t.top.some((r) => r.site === 'aiventure.ro') ? [...t.top, t.aiventure] : t.top);
  const paginiText = (t) => (t.pagini_aiventure.length ? `Paginile AiVenture citate: ${t.pagini_aiventure.map((p) => `aiventure.ro${p.pagina} (${p.de})`).join(', ')}.` : '');
  const topText = d.top.flatMap((t) => [topTitlu(t), topFraza(t), ...topRand(t).map((r) => `${r.loc}. ${r.site}: citat ${r.de}, numit ${r.numit} ${miscare(r)}`.trim()), paginiText(t), '']);
  const topHtml = d.top.map((t) => `<p style="margin:22px 0 4px;font-size:18px;font-weight:bold">${esc(topTitlu(t))}</p><p style="margin:0 0 8px">${esc(topFraza(t))}</p><table style="width:100%;border-collapse:collapse;font-size:15px"><tr>${[['Loc', 'left'], ['Site', 'left'], ['Citat ca sursă', 'right'], ['Numit în răspuns', 'right'], ['Mișcare', 'right']].map(([h, a]) => `<th style="padding:7px 6px;border-bottom:2px solid #c5ced6;text-align:${a};font-size:13px;color:#5b6b78">${h}</th>`).join('')}</tr>${topRand(t).map((r) => { const n = r.site === 'aiventure.ro', c = 'padding:7px 6px;border-bottom:1px solid #e3e8ec'; return `<tr${n ? ' style="background:#fff6dd;font-weight:bold"' : ''}><td style="${c};width:28px">${r.loc}</td><td style="${c}">${esc(r.site)}</td><td style="${c};text-align:right">${r.de}</td><td style="${c};text-align:right">${r.numit}</td><td style="${c};text-align:right;white-space:nowrap;color:${r.de < r.inainte ? '#c62828' : r.de > r.inainte && r.inainte != null ? '#2e7d32' : '#5b6b78'}">${miscare(r)}</td></tr>`; }).join('')}</table>${paginiText(t) ? `<p style="margin:10px 0 0;overflow-wrap:anywhere">${esc(paginiText(t))}</p>` : ''}`).join('') + (d.top.length ? '<p style="margin:8px 0 0;color:#5b6b78;font-size:13px">▲ mai multe răspunsuri, ▼ mai puține, = la fel ca la măsurătoarea dinainte, la „citat ca sursă”. Clasamentul se schimbă numai la o măsurătoare completă nouă. Citat ca sursă înseamnă link spre site. Numit înseamnă că numele apare în text. Niciuna nu înseamnă neapărat recomandat.</p>' : '');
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
