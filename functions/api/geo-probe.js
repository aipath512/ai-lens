/**
 * AI LENS™ — /api/geo-probe · v1.1 · 2026-12-01
 * Runner for the GEO Methodology, Stage 2, step 2.5 (BEFORE / AFTER measurement).
 * Studies: ECBTAX-GEO-2026-12 (ecbtax.com, default) · AIVENTURE-GEO-2026-12 (aiventure.ro, added v1.1).
 * Each study has its own frozen questions and its own cap; nothing is shared between studies.
 *
 * POST { study?, question, mode: 'A' | 'B', run: 1..5 }   (study omitted = ECBTAX-GEO-2026-12, as in v1.0)
 *   - question must be EXACTLY one of the frozen questions (checked by SHA-256 against the study's frozen list below);
 *     any other text is refused, so this endpoint cannot be used for anything else.
 *   - mode A: ChatGPT without tools (what the model knows).
 *   - mode B: ChatGPT with the web_search tool, approximate location Bucharest, Romania.
 *   - the question is sent as-is: no system text, no added instructions.
 * Returns { status, model, response_id, duration_ms, usage, web_search_calls, output_text, citations }.
 * Every call is also stored in D1 (AUDITDB, table geo_probe_runs) as evidence.
 * Hard cap: max stored calls per study (STUDIES below); after that the endpoint refuses.
 * GET → version, study, number of allowed questions, calls used.
 * Uses the existing OPENAI_API_KEY / OPENAI_MODEL of the AI-LENS project. Touches no other endpoint.
 */

const VERSION = '1.1';
const DEFAULT_STUDY = 'ECBTAX-GEO-2026-12';
const TIMEOUT_MS = 120000;
const LOCATION = { type: 'approximate', country: 'RO', city: 'Bucharest' };

// ECBTAX: SHA-256 of each frozen question (intrebari_v1.json) → question id
const ALLOWED_ECBTAX = new Map([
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

// AIVENTURE: SHA-256 of each frozen question (geo-studies/intrebari_aiventure_v1.0_2026-12-01.json) → question id
// A01–A15 = vizate (targeted), K16–K20 = control (pages not modified during the study)
const ALLOWED_AIVENTURE = new Map([
  ['8cf2f1bac5946cd5843bc9fc79e20dfe33dec462cfaeaed28ec721ad15fbec96', 'A01'],
  ['b2103b7031deda1072bab4c7fbd2a92e818e960ce62bf1844f599a3d9f4f5011', 'A02'],
  ['52bebca495a0189313bfeb96940b155bffd5a507e57945277a0b513615d29f01', 'A03'],
  ['821bd9a2e34131d8ea2fafd1a2643e6a1fb2c58d26146e6912ecff4919df5bd1', 'A04'],
  ['57f362ee1f88752bfe1485bf051adcc6796094abac19911605361b3a243d80ca', 'A05'],
  ['6fadddc7b7083b494f1e9de917f622a89ff13a5605c72c74c893719ef52aca8f', 'A06'],
  ['f25ea47958376169a6f248a7b94e6aa475e3d28976b83910fac7e182ef97d134', 'A07'],
  ['d053010479ebdd2946544263ccff1315ea3bfe664905a33e561bbdfce61e207d', 'A08'],
  ['c7533cda73e9173b500e3df511c0f282758dad08551be7d4f056cc10e2a95960', 'A09'],
  ['ff1c0a9e83151ad2be92f17711db197e5c83fed7e00949f02695b0c92ad43793', 'A10'],
  ['11411668c1880238bfb1c7eb362b8a902647772fd3b26d2f229cc8b5c4db6b0f', 'A11'],
  ['0613630d4805dc94702e421f85db8166e41b325161f1b2a01fa00f2bb7efda32', 'A12'],
  ['6184e4f28c33352e766b57d410766b58e7300b394ede0f6ec451bc62d4f206d9', 'A13'],
  ['afd0d7f185bd105a2bee7b7eee32a7f84841efb29c61b6e3f947cab8d8b7d3f8', 'A14'],
  ['2db4d1506ab83b4df3a9cda1663887fee087b2e7bc2cb46e5d7fab19a8408059', 'A15'],
  ['bc3f97d39452544f803d34af9614e8420b8428fe1c01859322fda14b62068e5e', 'K16'],
  ['007d1af5c1c052f0ded4c3e2c42cd075f3fdc79764760d3cc3bb2f706db9fc7f', 'K17'],
  ['17111833a33f2cf91239ecfc5be4efa73c457a3b80bc3ee424b16d0f9f94cbe3', 'K18'],
  ['2a8087a9102f6fe059f58c615191da58c4263f93f1f63fcecb37b49ea8b8da57', 'K19'],
  ['ea0d7492c2db780ec56cd4039a5636c8f9291c77dc19b7de9a521834700bb1b1', 'K20'],
]);

// study → frozen questions + hard cap of stored calls
const STUDIES = {
  'ECBTAX-GEO-2026-12': { allowed: ALLOWED_ECBTAX, max: 320 },     // 29 q x 5 runs x 2 modes = 290 + margin
  'AIVENTURE-GEO-2026-12': { allowed: ALLOWED_AIVENTURE, max: 440 } // 20 q x 5 runs x 2 modes = 200, BEFORE + AFTER = 400 + margin
};

const enc = new TextEncoder();
async function sha256(t) {
  const d = await crypto.subtle.digest('SHA-256', enc.encode(t));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const json = (o, status = 200) => new Response(JSON.stringify(o, null, 2), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });

async function used(env, study) {
  if (!env.AUDITDB) return null;
  const r = await env.AUDITDB.prepare('SELECT COUNT(*) AS n FROM geo_probe_runs WHERE study = ?').bind(study).first();
  return r ? r.n : 0;
}

export async function onRequestGet({ request, env }) {
  const q = new URL(request.url).searchParams.get('study');
  if (q && STUDIES[q]) return json({ service: 'geo-probe', version: VERSION, study: q, allowed_questions: STUDIES[q].allowed.size, calls_used: await used(env, q), max_calls: STUDIES[q].max });
  const all = {};
  for (const [k, v] of Object.entries(STUDIES)) all[k] = { allowed_questions: v.allowed.size, calls_used: await used(env, k), max_calls: v.max };
  const d = all[DEFAULT_STUDY];
  // v1.0 fields kept for the default study, plus the list of all studies
  return json({ service: 'geo-probe', version: VERSION, study: DEFAULT_STUDY, allowed_questions: d.allowed_questions, calls_used: d.calls_used, max_calls: d.max_calls, studies: all });
}

export async function onRequestPost({ request, env }) {
  let body;
  try { body = await request.json(); } catch { return json({ error: 'Invalid JSON' }, 400); }
  const question = String(body.question || '');
  const mode = body.mode === 'B' ? 'B' : body.mode === 'A' ? 'A' : null;
  const run = Number.isInteger(body.run) ? body.run : null;
  const STUDY = body.study == null ? DEFAULT_STUDY : String(body.study);
  const S = STUDIES[STUDY];
  if (!S) return json({ error: 'unknown study', studies: Object.keys(STUDIES) }, 400);
  if (!mode) return json({ error: "mode must be 'A' or 'B'" }, 400);
  const qhash = await sha256(question);
  const qid = S.allowed.get(qhash);
  if (!qid) return json({ error: 'question not in the frozen list', sha256: qhash }, 403);
  if (!env.OPENAI_API_KEY) return json({ error: 'OPENAI_API_KEY not configured' }, 503);
  if (!env.AUDITDB) return json({ error: 'AUDITDB not bound; refusing to run without an evidence log' }, 503);
  if ((await used(env, STUDY)) >= S.max) return json({ error: 'study cap reached', study: STUDY, max_calls: S.max }, 429);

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
