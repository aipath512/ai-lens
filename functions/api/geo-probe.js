/**
 * AI LENS™ — /api/geo-probe · v1.0 · 2026-12-01
 * Runner for the GEO Methodology, Stage 2, step 2.5 (BEFORE / AFTER measurement).
 * Study: ECBTAX-GEO-2026-12 (ecbtax.com).
 *
 * POST { question, mode: 'A' | 'B', run: 1..5 }
 *   - question must be EXACTLY one of the frozen questions (checked by SHA-256 against ALLOWED below);
 *     any other text is refused, so this endpoint cannot be used for anything else.
 *   - mode A: ChatGPT without tools (what the model knows).
 *   - mode B: ChatGPT with the web_search tool, approximate location Bucharest, Romania.
 *   - the question is sent as-is: no system text, no added instructions.
 * Returns { status, model, response_id, duration_ms, usage, web_search_calls, output_text, citations }.
 * Every call is also stored in D1 (AUDITDB, table geo_probe_runs) as evidence.
 * Hard cap: MAX_RUNS stored calls for this study; after that the endpoint refuses.
 * GET → version, study, number of allowed questions, calls used.
 * Uses the existing OPENAI_API_KEY / OPENAI_MODEL of the AI-LENS project. Touches no other endpoint.
 */

const VERSION = '1.0';
const STUDY = 'ECBTAX-GEO-2026-12';
const MAX_RUNS = 320; // 29 questions x 5 runs x 2 modes = 290, plus margin for retries
const TIMEOUT_MS = 120000;
const LOCATION = { type: 'approximate', country: 'RO', city: 'Bucharest' };

// SHA-256 of each frozen question (intrebari_v1.json) → question id
const ALLOWED = new Map([
  ['7d179405f732daa2f4d4bc8de84d3331292f23ae0974df80d58bc31a10aeb6ae', 'C01'],
  ['184f92a8968e30a59a6921b3230b9359e98cdf318ffdca689319d307dd79cad1', 'C02'],
  ['4fc3cb3d71bb24e376724964abcceb97b19edee41327b79290b1281c23bb88dc', 'C03'],
  ['ae9d5e6cae95e96d90472b8ce5a45958f69f56a267de69ad19e171be23744b40', 'C05'],
  ['0cb88daa48bebddee9c917ff67bfdd9698a32ba54d2dee55fc798a5e356f74ce', 'C06'],
  ['1cf785061cbe308c708034548fa2d5a2546599e3ff43e1732ccc46da8d8c0c53', 'C08'],
  ['ae6701b6098b578a4b62050b0e7d33b65b49acd0b5bab8f6ab87a502592f6927', 'C09'],
  ['22fd8962cfe78d3b9d09c4735281fc6c6d48db294360962a2db9cf24b399e8f1', 'C11'],
  ['a88546b57dd3527a1f94d18e086657b2c3540b09fed9f8404b06447c5fc314a5', 'C12'],
  ['985e06a561c03e7428974d1309b1164e74d590b4ff1fff3a4d1a579a1e0b2db0', 'C13'],
  ['2841ebff5ab0782a4975dbacb1c7702f582a0f7fe848ff48a8f9fd0b024618be', 'C18'],
  ['030543616be2709326b382f02b490e1e74fcfc8dee8d2e953cc6dfd89a656254', 'C19'],
  ['0c639e3a26cd7d6ff0bd9921464f42b82815753c45a4c89187360f9d722882f5', 'C20'],
  ['ae8c22c0e9d0fdbe67a370f0236d0272bcad8aec28b8b2e797c164d3aae427cf', 'C21'],
  ['979642749fe6ff090b96cd33829fb1275a9b28d18b3833ac89596625b531d201', 'C22'],
  ['12caeea65462df5d1a311aa507bbf22a17cd51161f5cc5582b4832f753e6651b', 'C23'],
  ['327ef942a470e00224230067f641506791584e8338776318390df06581776217', 'C25'],
  ['452cc3326c151910ba2018bd37cba2ccab8066d50438e7dc3890a4d5b5e5837c', 'C26'],
  ['0ef304616cb1aaa50d4400dadcc1915a35bda7b5b7d9014992a0ee48a80db295', 'C27'],
  ['540d0f7b388a23757cb6e6ecb624d4496158fe75f47fc21311f5e43ffa105167', 'C28'],
  ['24c85107136d9e6f67a9c657a327dde7ad90d3bda80aa32e0c35768a9fac3d6b', 'C29'],
  ['d3625961b275b039edc8a63507374d19d9a2c4aa589280e5dd8097e0d267bc85', 'C30'],
  ['b6fef1971fe47337496f8e91cbb16d4353787115ca9d45cbbdb875b50d046e9b', 'C31'],
  ['1d1969eca00a27c8d27320b2b25e326a0494be82adeda8ab21aa83bd69f04aa6', 'C32'],
  ['c0d92e6654f73a22c08325565147631e7489b6746aa346194635cea47e5a1a13', 'C35'],
  ['4e34573c28d25f4160991359d95a9f1378f383753485cb27a8bf20a92ec5e42f', 'I1'],
  ['638ea2413d1f82370591a8ecc2ae683bdb565eb185de0da00c1e4e299d57486f', 'I2'],
  ['9f85a8b778df24a87f1a274021a7d4bf78ba2bfdefb8e1553b281ea3b99381b4', 'I3'],
  ['0e8950bec4b5bd68abfa5690ff3171d437b30db92987818f510207bcd1865853', 'I4'],
]);

const enc = new TextEncoder();
async function sha256(t) {
  const d = await crypto.subtle.digest('SHA-256', enc.encode(t));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const json = (o, status = 200) => new Response(JSON.stringify(o, null, 2), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });

async function used(env) {
  if (!env.AUDITDB) return null;
  const r = await env.AUDITDB.prepare('SELECT COUNT(*) AS n FROM geo_probe_runs WHERE study = ?').bind(STUDY).first();
  return r ? r.n : 0;
}

export async function onRequestGet({ env }) {
  return json({ service: 'geo-probe', version: VERSION, study: STUDY, allowed_questions: ALLOWED.size, calls_used: await used(env), max_calls: MAX_RUNS });
}

export async function onRequestPost({ request, env }) {
  let body;
  try { body = await request.json(); } catch { return json({ error: 'Invalid JSON' }, 400); }
  const question = String(body.question || '');
  const mode = body.mode === 'B' ? 'B' : body.mode === 'A' ? 'A' : null;
  const run = Number.isInteger(body.run) ? body.run : null;
  if (!mode) return json({ error: "mode must be 'A' or 'B'" }, 400);
  const qhash = await sha256(question);
  const qid = ALLOWED.get(qhash);
  if (!qid) return json({ error: 'question not in the frozen list', sha256: qhash }, 403);
  if (!env.OPENAI_API_KEY) return json({ error: 'OPENAI_API_KEY not configured' }, 503);
  if (!env.AUDITDB) return json({ error: 'AUDITDB not bound; refusing to run without an evidence log' }, 503);
  if ((await used(env)) >= MAX_RUNS) return json({ error: 'study cap reached', max_calls: MAX_RUNS }, 429);

  const payload = { model: env.OPENAI_MODEL || 'gpt-5.6-terra', input: question };
  if (mode === 'B') payload.tools = [{ type: 'web_search', user_location: LOCATION }];

  const t0 = Date.now();
  let out = { status: 'ERROR', model: null, response_id: null, usage: null, web_search_calls: 0, output_text: '', citations: [], error: null };
  try {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
    const r = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST', signal: ac.signal,
      headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    clearTimeout(timer);
    const data = await r.json().catch(() => null);
    if (!r.ok || !data) {
      out.error = `HTTP ${r.status}: ${JSON.stringify(data?.error || data || '').slice(0, 300)}`;
    } else {
      out.status = 'OK';
      out.model = data.model || null;
      out.response_id = data.id || null;
      out.usage = data.usage || null;
      const texts = [], cites = [];
      for (const item of data.output || []) {
        if (item.type === 'web_search_call') out.web_search_calls++;
        if (item.type === 'message') for (const c of item.content || []) {
          if (c.type === 'output_text') {
            texts.push(c.text || '');
            for (const a of c.annotations || []) if (a.type === 'url_citation') cites.push({ url: a.url, title: a.title || '' });
          }
        }
      }
      out.output_text = texts.join('\n');
      out.citations = cites;
    }
  } catch (e) {
    out.error = e?.name === 'AbortError' ? `TIMEOUT after ${TIMEOUT_MS / 1000}s` : String(e?.message || e);
  }
  out.duration_ms = Date.now() - t0;

  await env.AUDITDB.prepare(`INSERT INTO geo_probe_runs (created, study, question_id, question_sha256, mode, run, status, model, response_id, duration_ms, usage, web_search_calls, output_text, citations, error)
    VALUES (datetime('now'), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(STUDY, qid, qhash, mode, run, out.status, out.model, out.response_id, out.duration_ms, JSON.stringify(out.usage), out.web_search_calls, out.output_text, JSON.stringify(out.citations), out.error).run();

  return json({ study: STUDY, question_id: qid, question_sha256: qhash, mode, run, ...out }, out.status === 'OK' ? 200 : 502);
}
