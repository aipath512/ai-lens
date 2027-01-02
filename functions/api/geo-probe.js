/**
 * AI LENS™ — /api/geo-probe · v1.13.4 · 2027-01-02
 * Runner for the GEO Methodology, Stage 2, step 2.5 (BEFORE / AFTER measurement).
 * Studies: ECBTAX-GEO-2026-12 (ecbtax.com, default) · AIVENTURE-GEO-2026-12 (aiventure.ro, added v1.1).
 * Each study has its own frozen questions and its own cap; nothing is shared between studies.
 *
 * v1.2 — new optional field `engine`: chatgpt (default, unchanged from v1.1) | perplexity | gemini | claude.
 *   Same frozen questions, same D1 evidence table (new column `engine`, added automatically), separate cap per engine.
 *   Uses the keys already configured in the AI-LENS project: OPENAI / PERPLEXITY / GEMINI / ANTHROPIC.
 *
 * POST { study?, engine?, question, mode: 'A' | 'B', run: 1..5 }
 *   - question must be EXACTLY one of the frozen questions (checked by SHA-256 against the study's frozen list below);
 *     any other text is refused, so this endpoint cannot be used for anything else.
 *   - mode A: the model without web search (what the model knows). Not available for perplexity (it always searches).
 *   - mode B: the model with its own web search, location Bucharest, Romania where the API accepts a location
 *     (ChatGPT, Claude, Perplexity). Gemini's API takes no location: its searches run from Google's side.
 *   - the question is sent as-is: no system text, no added instructions.
 * Returns { status, engine, model, response_id, duration_ms, usage, web_search_calls, output_text, citations }.
 * Every call is stored in D1 (AUDITDB, table geo_probe_runs) as evidence. Hard cap per study and engine.
 * v1.2.1 — a failed call returns HTTP 200 with status 'ERROR' and the error text (a 502 was replaced by Cloudflare's page).
 * v1.3.0 — study AIVENTURE-GOOGLE-2026-12: the same 20 frozen questions on google (classic results + AI Overview, one
 *   observation), ai_mode and copilot, read through SerpApi (secret SERPAPI_KEY). ChatGPT data and caps are untouched.
 *   - free quota only: the remaining searches are read before every call; the call is refused if too few are left or the plan is paid.
 *   - a question already answered (engine + run) is refused, so repeated requests cannot burn the quota.
 *   - AI Overview: present / absent / unknown. Unknown is stored as PARTIAL and may be repeated; it is never counted as absent.
 * v1.4.0 — study AIVENTURE-A15-2026-12: question A15 (10 runs) + control K16 (3 runs) per engine and stage.
 *   run 1..10 = T0, 11..20 = T+7, 21..30 = T+30 (control: 1..3, 11..13, 21..23). A run already OK is refused. Mode B only.
 * v1.5.0 — study AIVENTURE-AMPRENTA-2026-12: A09, A10, A14 (questions without a matching page), 10 runs per stage; run 1..10 = T0, 21..30 = T+30.
 * v1.6.0 — study AIVENTURE-ROBOT-GOOGLE: 6 unbranded questions, google + ai_mode, recurring. run = today's date in Bucharest
 *   (YYYYMMDD). A new date is refused until 2 days after the previous one; at most 2 attempts per question, engine and date.
 * v1.7.0 — the robot runs every day: 2 of the 6 questions per day, in rotation, so each question is read every 3 days
 *   (at most 6 searches a day, about 186 a month, inside the free plan). GET on this study returns today's questions.
 * v1.8.0 — the robot also asks ChatGPT (mode B, same 2 questions of the day). Paid from the existing OpenAI credit:
 *   at most 80 calls per calendar month (about 0.06 USD each, under 5 USD); after that ChatGPT is refused until next month.
 * v1.9.0 — study SERVICE-AUTO-BUC-2026-12: 5 unbranded questions about car repair shops in Bucharest, ChatGPT only, mode B, 3 runs, at most 18 calls.
 * v1.10.0 — study AIVENTURE-PATRON-2026-12: 15 unbranded buyer questions (TOF/MOF/BOF/budget), ChatGPT only, mode B, 3 runs, at most 48 calls.
 * v1.11.0 — the same 15 AIVENTURE-PATRON questions on google (AI Overview + classic results) and ai_mode, at most 18 calls per engine.
 * v1.13.0 — study AIVENTURE-TOF15-2027-01: 15 TOF questions chosen by Dan Ionescu, google + ai_mode only, at most 48 calls per engine.
 * v1.13.4 — TOF15: three ChatGPT web-search rounds, 45 calls maximum, with unique reservations.
 * v1.13.4 — TOF15 T01 web-only reset: three capped independent calls; completed web search required.
 * v1.14.0 — study MACO-MOTORS-2027-01: 15 unbranded TOF/MOF/BOF questions chosen by Dan Ionescu, ChatGPT only, mode B, 3 runs, at most 48 calls.
 * GET → version, studies, calls used per engine.
 */

const VERSION = '1.14.0';
const DEFAULT_STUDY = 'ECBTAX-GEO-2026-12';
const TIMEOUT_MS = 120000;
const LOCATION = { type: 'approximate', country: 'RO', city: 'Bucharest' };
const ENGINES = ['chatgpt', 'perplexity', 'gemini', 'claude'];
const SERP_ENGINES = ['google', 'ai_mode', 'copilot'];
const SERP_RUNS = 3;        // 20 q x 3 runs per engine
const SERP_RESERVE = 4;     // searches always left unused in the free plan
const SERP_COST = { google: 2, ai_mode: 1, copilot: 1 }; // worst case per question (AI Overview may need a second request)
const OTHER_ENGINE_CAP = 200; // per study, per engine other than chatgpt: 20 q x 5 runs x 2 modes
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

// AIVENTURE-ROBOT-GOOGLE: geo-studies/aiventure-robot-google/intrebari_robot_v1.0_2026-12-29.json
const ALLOWED_ROBOT = new Map([
  ['49d75e3eb35dc60b616205a0da133ba374da69d6194087f1522608e242f92090', 'R1'],
  ['532ead1b459791ca936a8cafda0768b01a7739735ee30ecc2cc7ef1694880416', 'R2'],
  ['ccb2ac00a766824763965638bc9944678c75331dfd959f0d241ec8893538f5dd', 'R3'],
  ['81833294819ecb5abd745d7bd94d04c93d37e4cae74332bdbf06a2e1ba671c32', 'R4'],
  ['0ba52e29d8844f1a1d9875a35577158154d0fc7ad43a70f0823f91a988545fb3', 'R5'],
  ['4235415b777b197c86667b1445d6d610c731cbf9088c1857c9a33e4131147954', 'R6'],
]);
// SERVICE-AUTO-BUC: geo-studies/service-auto-bucuresti-2026-12/intrebari_v1.0_2026-12-29.json
const ALLOWED_SERVICE_AUTO = new Map([
  ['fd55d208a4b72eaa34e8a0dbd4c8557118295d0dca452e1bf3ac10fd04c23054', 'S01'],
  ['27228e520d8296e7f63707d8f126d3ab3012d3cdd0a6514e802b6425fe27fd6a', 'S02'],
  ['7a4ba1293963dbe7998b95303f123662f4c1eb9292a29b8af580fad0d7f7815c', 'S03'],
  ['4e845db5483992ebbb17d8a9715c64b2c0fdca571139c7fd5c73f9744cab75d6', 'S04'],
  ['24c12349254c0c982b6fdf0384b746066b9c70f5e920e36d81dd48b7c5da013f', 'S05'],
]);
// MACO-MOTORS: geo-studies/maco-motors-2027-01/intrebari_v1.0_2027-01-02.json
const ALLOWED_MACO = new Map([
  ['14905e49efd28074667333bfbe0340c8c107e7040a3e9d801ceff1cb1df6f41b', 'T01'],
  ['35259b28ed1899e6570386ee4deaa98785771f337cf6e3a550a3d37272feaf66', 'T02'],
  ['ae8d3c9b7553b1658c5912056d1d8f2bbb7961c9a478070771ae3282ccb43b9d', 'T03'],
  ['3064fb3b6cb061c8472984529576e82c08f59ce770b3deb69bc8bd648df2b401', 'T04'],
  ['cc4f197c0df845f215660372a0a05ba692de66e2e02aa54c6f3b0df607ba58ac', 'T05'],
  ['91c1386c962633f3795d181fc192f06a1d29c9e14c564999fef193cb56b0bd77', 'M01'],
  ['eea63e5b289121730ccc3f7c030005112a85b8e2ea36947c175c62c3388a4ca1', 'M02'],
  ['6cc939c48601af7419ce989121798eb193ef2a7e8cd7eaa5b8a16eac32607dab', 'M03'],
  ['dd552ddf0777d21fe933bbc08a4819ed05375bec5a4c14c14cec66691c68b2bf', 'M04'],
  ['935193d4ea265de4870c0516a10a82b4ec00096bd4bf1d381adbd892900f1a8c', 'M05'],
  ['a650548ff91e4ad418ceeb5c49bc7c8567d84a5ce44ff824cd6f5efda5a093c3', 'B01'],
  ['dcfc673cfc2b57ff007cbfcc11fad2a18552ac0a79dd709d455231c1fa2bf811', 'B02'],
  ['27aa817a209c6c1f417472d40bca090bd89ac1fbc1a60d2e790d275ed39ed610', 'B03'],
  ['b981bb9484b7ac513a99283a049dedb9aa1b8d4a4621a1a320352032a82d3dcc', 'B04'],
  ['fcd663848621865131e73e2f45c5f8743c95a28270bd53395fe691e1e73c559d', 'B05'],
]);
// AIVENTURE-PATRON: geo-studies/aiventure-patron-2026-12/intrebari_v1.0_2026-12-30.json
const ALLOWED_PATRON = new Map([
  ['8c2217407a5bf1bd77d329528b97a6e3c11e176c58ac29e5a651a2ef0a39a6e3', 'P01'],
  ['fb59ea50e9f921f3296e2fff43e22f082604f00f1432b399fc9b1ed231123e0a', 'P02'],
  ['374a58d71c82adc7fa0c00ea949233d662377861d72f36ba9f9d053a3ce9d696', 'P03'],
  ['bd569b639d710181d67355b750de15a4fdf7f4e447aa07e4254d4c06fca382dc', 'P04'],
  ['3947aa8b1918602f8f4be2a1a2c69191f08c5a26ff45c5577b4500eec90db575', 'P05'],
  ['9a6695252b521c40cfa5a74d6cea1ea3ee02e7d3e1b96e5e0298385598a51c99', 'P06'],
  ['e374b009ac9f36c53910ebc49d3926e228c16ca4ca74e4fa2ae5f5d0d89d0c14', 'P07'],
  ['2d6dfca096cf15e43d554c47171bccae67a9d748087ce82016a0e9c7b21664f6', 'P08'],
  ['6336f84f2ef12279cde050e8b741a23714806dbd6af33caec4454b3193358a3f', 'P09'],
  ['8537e3c8abbba3d8001ba0995db154e28c3d7aab50faefbbfc57ed559b0ea829', 'P10'],
  ['ed7b210275074ca4e496330573840aa1f126c7fb99d57b8e228c9b2262d184f6', 'P11'],
  ['131de5c1abccee649e5e822cf9e10c64b3cded1bfb135205fa664b0ffb7e7fd5', 'P12'],
  ['3276b46f6ff0a67a10d75cf96bdf835c6868fba5c1bc260e0638c468d48b8f27', 'P13'],
  ['8ec26f496d27f5e37dd3ac53629497a329fd0e305fc4df1cc6d87fd0dd3d62e4', 'P14'],
  ['324bcff40e530a1239c24eccf239e427757d3965a9c6aec64c9bd96e613ee8ef', 'P15'],
]);
// AIVENTURE-TOF15: geo-studies/aiventure-tof15-2027-01/intrebari_v1.0_2027-01-02.json
const ALLOWED_TOF15 = new Map([
  ['afb5d4059fba3e29eaef01ca88e48a585eeb507c5cf0a99dcc77e9f2b2c70eb9', 'T01'],
  ['fb59ea50e9f921f3296e2fff43e22f082604f00f1432b399fc9b1ed231123e0a', 'T02'],
  ['374a58d71c82adc7fa0c00ea949233d662377861d72f36ba9f9d053a3ce9d696', 'T03'],
  ['bd350ddb18d23250380f97beaf71febe446ea01b789e2d96adf694453dd2bc0b', 'T04'],
  ['3947aa8b1918602f8f4be2a1a2c69191f08c5a26ff45c5577b4500eec90db575', 'T05'],
  ['a351e13f26ec13ce3aa61dae467ec0d29f23b7aa2874811ab53c1db3a46f912b', 'T06'],
  ['40c92196150e908d80a176a25f15c14c2f7f0c902487d4632ea4c709afa20d80', 'T07'],
  ['a0b3ce682f47bb25d08881e20e5afc42d6a261f1978a14e0b1d5094e493dd026', 'T08'],
  ['438b2ebf12d50ae168e57884231dc00d1c0c36c01fab30d04d2957ff13e9dac0', 'T09'],
  ['1c7039b7a7d8e0ced85d86ca7608fc7a3f63b6f88234292319c2c9814006fd19', 'T10'],
  ['503b08b3a4d52a839b90389d6a239ce5b4344ac50c06c60b76f5c76f1211216b', 'T11'],
  ['804dbae0eeaabbeff7939a9d3b266cbe1e68da36ee341a9cc10181962c0cf0e8', 'T12'],
  ['a4da634bc0a827834960426a5ca2be983eb29ec4c81c54b3a3876593884559b3', 'T13'],
  ['a468d6fdb96151c8be83628432e26884f4fdd40670d4e574157113e94cf35847', 'T14'],
  ['2966b976474155ac8194125d4dc01c72aaa29a8a5a595e4d558d19f0e9e7130d', 'T15'],
]);
const dayNumber = (n) => Date.UTC(Math.floor(n / 10000), Math.floor(n / 100) % 100 - 1, n % 100) / 86400000;
const ROBOT_CHATGPT_PER_MONTH = 80;
const robotIds = (run) => { const k = dayNumber(run) % 3; return [`R${2 * k + 1}`, `R${2 * k + 2}`]; };
const todayRun = () => Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Bucharest', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()).replace(/-/g, ''));

// study → frozen questions + hard cap of stored ChatGPT calls (unchanged from v1.1)
const ALLOWED_COMMERCIAL_75 = new Map([
  [
    "8c2217407a5bf1bd77d329528b97a6e3c11e176c58ac29e5a651a2ef0a39a6e3",
    "TOF01"
  ],
  [
    "fb59ea50e9f921f3296e2fff43e22f082604f00f1432b399fc9b1ed231123e0a",
    "TOF02"
  ],
  [
    "374a58d71c82adc7fa0c00ea949233d662377861d72f36ba9f9d053a3ce9d696",
    "TOF03"
  ],
  [
    "fe0ee057c2285577ea0b138f1f66e3f0f1fb1babc219d5cc23fcb655824734c2",
    "TOF04"
  ],
  [
    "ece9ed12419042707cb6ed4cc6b3004e68218f59521196e974e39354618344ee",
    "TOF05"
  ],
  [
    "024a058f287d9e3d96ec4f2522abd9b3c4eca5e3465b426dceef22bf35b9c9e0",
    "TOF06"
  ],
  [
    "6a8d5e019d6f7ae24f8094b3625c89eef16cdac2c11da1e94c15c5eb602b1261",
    "TOF07"
  ],
  [
    "c00b6bc7784d5cb31d9ec8a5795fe8b5560d1f0afad793b02e917a1ed0afc74c",
    "TOF08"
  ],
  [
    "afb5d4059fba3e29eaef01ca88e48a585eeb507c5cf0a99dcc77e9f2b2c70eb9",
    "TOF09"
  ],
  [
    "1bcc82444b3f65838bda6fdb455a53634c501c6461f6084050275ee4fd9fad9c",
    "TOF10"
  ],
  [
    "45770aef36b5af84095521e302abe851252f7da71f1b4aca4ae1d365e58698fc",
    "TOF11"
  ],
  [
    "f66c6da95ed398c79018faeb5819d478bd08bab65c42de7f55964e4fb260c712",
    "TOF12"
  ],
  [
    "f787a03615b26b79261691360ac3caad23d65aba2a7c2b54a3ac61291fdfde62",
    "TOF13"
  ],
  [
    "6837b9cda13be738e298243cdf17be2659132da8b469d4fbdb436541561f71f1",
    "TOF14"
  ],
  [
    "6be4865528afff1397a6dc20a52e9e1d8b27725c4c78e2f8bd83e127bbcf8165",
    "TOF15"
  ],
  [
    "1ebeabb0e93ccbf83d560845a2f214de869bc760f767c0f47ca9f279a41f7119",
    "TOF16"
  ],
  [
    "31838798d5fd7db1f17ff29874358205d980d3364f307ba6e7dc7688d3abd91a",
    "TOF17"
  ],
  [
    "a231c48c3927d880d2fa05a588390dedeea8fd3a961cd14124d4725ea8410cda",
    "TOF18"
  ],
  [
    "f74242f3a6d7f5dfd18889896a5a380c3ac93f91887311592f355b7c163ac489",
    "TOF19"
  ],
  [
    "6b065cd6f3a627d3950f1c93e2e427934a78ec8cb6d830d42ae3f94474477c65",
    "TOF20"
  ],
  [
    "a6e0942625641a21322fa86747df39796832447ece0f6e74ee5d1c5d143a92a0",
    "TOF21"
  ],
  [
    "1d1fd54587d58d3331560d459a45447b94920df677cc338faf6819252e79684d",
    "TOF22"
  ],
  [
    "79c9ebf92ff036bf3f5906b795713fea57732eff5a30601f294003d3a8f33bcb",
    "TOF23"
  ],
  [
    "5961a0c1c8691f832709030aad53711511c867454dfea2f2fd8033c1ea262177",
    "TOF24"
  ],
  [
    "ebe68fc1ac2ff53785d1199248f70e1d334e5e717912d1ab7153da7c36a7d848",
    "TOF25"
  ],
  [
    "bd569b639d710181d67355b750de15a4fdf7f4e447aa07e4254d4c06fca382dc",
    "MOF01"
  ],
  [
    "3947aa8b1918602f8f4be2a1a2c69191f08c5a26ff45c5577b4500eec90db575",
    "MOF02"
  ],
  [
    "9a6695252b521c40cfa5a74d6cea1ea3ee02e7d3e1b96e5e0298385598a51c99",
    "MOF03"
  ],
  [
    "57f362ee1f88752bfe1485bf051adcc6796094abac19911605361b3a243d80ca",
    "MOF04"
  ],
  [
    "0613630d4805dc94702e421f85db8166e41b325161f1b2a01fa00f2bb7efda32",
    "MOF05"
  ],
  [
    "47b636302961b63bd3d5a2d66979f0ec00a681dbcaa3cae146d4148f5a33d7ec",
    "MOF06"
  ],
  [
    "09798d4d659356294004035fd6f78e5b00a38fb04b1511483ac618b84589b6b4",
    "MOF07"
  ],
  [
    "e4ef117ad4f32728b201c9ebb14e5a0712fe97b419e9665298539ded719dc283",
    "MOF08"
  ],
  [
    "63ca75eab3776b15b7feccce06d9b201845632d5baecb58957fe66c69865edc9",
    "MOF09"
  ],
  [
    "ee8bdf8be2cb15deddb133bfcd48aa434c5298345ba4c59f7413bee6894de388",
    "MOF10"
  ],
  [
    "4386f57a30989656050864039d8a0072074440f7bb3dba78aa8f74a1326daabe",
    "MOF11"
  ],
  [
    "4ba7799997399ce3eaceb1e9a5e5032e6b328e1bfedce3c9bfbaa3549ad8ea96",
    "MOF12"
  ],
  [
    "2b236105aeb4aed30bf40a28ad4cc7a0c9fc6b5e6e16d1fec0f269985e4761d5",
    "MOF13"
  ],
  [
    "9a3270f8176e948924a75a1a1e8cc712f2bfdae6e2d3df17f09c91057fab42b9",
    "MOF14"
  ],
  [
    "a54b38358156682b49c0b2e652fd1db843f827a5a52043610f8efe85355aea0f",
    "MOF15"
  ],
  [
    "2d4eb8c6906b049d488392d782c0d3abab43f8eaeda8ec3f85ed8c94a15e1b5f",
    "MOF16"
  ],
  [
    "1187ecfe6f4754c17313dc005c6460ef16b5845da08f15ddff67d69ff6a3e6c1",
    "MOF17"
  ],
  [
    "81eb0d3b26148665d2770d09deb2d98f771664b41718b39a35be4582c50faf16",
    "MOF18"
  ],
  [
    "6d7f00633fdd5154a21049262bbfdcaa43843d1aba8784381bf3adf77d0cf890",
    "MOF19"
  ],
  [
    "0559c429846b05a5e9973e5cb5dbe37c25d203aa96c10da3d7414b107a855bf9",
    "MOF20"
  ],
  [
    "560c250f2257648e82af3a714dbcacf97cb7a89b41531b1888348388b54d0aef",
    "MOF21"
  ],
  [
    "b297f60426677849dd8c5710226cf86c7a19822b21cc9d971366a927defe53fa",
    "MOF22"
  ],
  [
    "6ac00d86626682a45ec47ea4ccca3e4ca56b0c9a41f99c0143297d3692b49349",
    "MOF23"
  ],
  [
    "d885654f395d016ee120ba1afa8b1f34e0f6a56e34d8332841e030b2aa9c424f",
    "MOF24"
  ],
  [
    "55ae66b99118edfd72aa6c00c08d1199bc75246b71ce49ff808e4d38dfa184cd",
    "MOF25"
  ],
  [
    "e374b009ac9f36c53910ebc49d3926e228c16ca4ca74e4fa2ae5f5d0d89d0c14",
    "BOF01"
  ],
  [
    "2d6dfca096cf15e43d554c47171bccae67a9d748087ce82016a0e9c7b21664f6",
    "BOF02"
  ],
  [
    "6336f84f2ef12279cde050e8b741a23714806dbd6af33caec4454b3193358a3f",
    "BOF03"
  ],
  [
    "8537e3c8abbba3d8001ba0995db154e28c3d7aab50faefbbfc57ed559b0ea829",
    "BOF04"
  ],
  [
    "ed7b210275074ca4e496330573840aa1f126c7fb99d57b8e228c9b2262d184f6",
    "BOF05"
  ],
  [
    "131de5c1abccee649e5e822cf9e10c64b3cded1bfb135205fa664b0ffb7e7fd5",
    "BOF06"
  ],
  [
    "3276b46f6ff0a67a10d75cf96bdf835c6868fba5c1bc260e0638c468d48b8f27",
    "BOF07"
  ],
  [
    "8ec26f496d27f5e37dd3ac53629497a329fd0e305fc4df1cc6d87fd0dd3d62e4",
    "BOF08"
  ],
  [
    "324bcff40e530a1239c24eccf239e427757d3965a9c6aec64c9bd96e613ee8ef",
    "BOF09"
  ],
  [
    "8cf2f1bac5946cd5843bc9fc79e20dfe33dec462cfaeaed28ec721ad15fbec96",
    "BOF10"
  ],
  [
    "b2103b7031deda1072bab4c7fbd2a92e818e960ce62bf1844f599a3d9f4f5011",
    "BOF11"
  ],
  [
    "52bebca495a0189313bfeb96940b155bffd5a507e57945277a0b513615d29f01",
    "BOF12"
  ],
  [
    "821bd9a2e34131d8ea2fafd1a2643e6a1fb2c58d26146e6912ecff4919df5bd1",
    "BOF13"
  ],
  [
    "6fadddc7b7083b494f1e9de917f622a89ff13a5605c72c74c893719ef52aca8f",
    "BOF14"
  ],
  [
    "f25ea47958376169a6f248a7b94e6aa475e3d28976b83910fac7e182ef97d134",
    "BOF15"
  ],
  [
    "d053010479ebdd2946544263ccff1315ea3bfe664905a33e561bbdfce61e207d",
    "BOF16"
  ],
  [
    "c7533cda73e9173b500e3df511c0f282758dad08551be7d4f056cc10e2a95960",
    "BOF17"
  ],
  [
    "ff1c0a9e83151ad2be92f17711db197e5c83fed7e00949f02695b0c92ad43793",
    "BOF18"
  ],
  [
    "11411668c1880238bfb1c7eb362b8a902647772fd3b26d2f229cc8b5c4db6b0f",
    "BOF19"
  ],
  [
    "6184e4f28c33352e766b57d410766b58e7300b394ede0f6ec451bc62d4f206d9",
    "BOF20"
  ],
  [
    "afd0d7f185bd105a2bee7b7eee32a7f84841efb29c61b6e3f947cab8d8b7d3f8",
    "BOF21"
  ],
  [
    "2db4d1506ab83b4df3a9cda1663887fee087b2e7bc2cb46e5d7fab19a8408059",
    "BOF22"
  ],
  [
    "08cc9cf06ff373b7f7b8f6b38deb10c2d4362889afa3bebdfe4d4bc7d4bc4e55",
    "BOF23"
  ],
  [
    "4651a1fcd07cd739ef5afb5ca4b1ba04b611fc85ac119e3f7f2ba5455731d37e",
    "BOF24"
  ],
  [
    "ea756a551e6fea31e77553a68953e3d5b8ef48f4ac14c007eec841efd831d335",
    "BOF25"
  ]
]);
const STUDIES = {
  'AIVENTURE-COMMERCIAL-75-2027-01': { allowed: ALLOWED_COMMERCIAL_75, max: 225, engines: ['chatgpt','ai_mode'], engineMax: 75, strict: true },
  'ECBTAX-GEO-2026-12': { allowed: ALLOWED_ECBTAX, max: 320 },     // 29 q x 5 runs x 2 modes = 290 + margin
  'AIVENTURE-GEO-2026-12': { allowed: ALLOWED_AIVENTURE, max: 700 }, // t0 + t1 = 326 calls; 700 leaves room for three more rounds of 120 (t2, t3, t4)
  'AIVENTURE-A15-2026-12': { allowed: new Map([...ALLOWED_AIVENTURE].filter(([, id]) => id === 'A15' || id === 'K16')), max: 60, engineMax: 60, perStage: { A15: 10, K16: 3 } }, // 39 calls per engine + margin for errors
  'AIVENTURE-AMPRENTA-2026-12': { allowed: new Map([...ALLOWED_AIVENTURE].filter(([, id]) => ['A09', 'A10', 'A14'].includes(id))), max: 75, engineMax: 75, perStage: { A09: 10, A10: 10, A14: 10 } }, // 60 calls + margin for errors
  'SERVICE-AUTO-BUC-2026-12': { allowed: ALLOWED_SERVICE_AUTO, max: 18, engines: ['chatgpt'], perStage: { S01: 3, S02: 3, S03: 3, S04: 3, S05: 3 } }, // 15 calls + margin for errors
  'MACO-MOTORS-2027-01': { allowed: ALLOWED_MACO, max: 48, engines: ['chatgpt'], perStage: Object.fromEntries([...ALLOWED_MACO.values()].map((id) => [id, 3])) }, // 45 calls + margin for errors
  'AIVENTURE-PATRON-2026-12': { allowed: ALLOWED_PATRON, max: 48, engines: ['chatgpt', 'google', 'ai_mode'], engineMax: 18, perStage: Object.fromEntries([...ALLOWED_PATRON.values()].map((id) => [id, 3])) }, // 45 calls + margin for errors
  'AIVENTURE-TOF15-2027-01': { allowed: ALLOWED_TOF15, max: 45, engines: ['google', 'ai_mode', 'chatgpt'], engineMax: 48, perStage: Object.fromEntries([...ALLOWED_TOF15.values()].map((id) => [id, 3])) }, // 3 rounds of 15 + margin
  'AIVENTURE-TOF15-WEB-T01-2027-01': { allowed: new Map([...ALLOWED_TOF15].filter(([,id]) => id === 'T01')), max: 3, engines: ['chatgpt'], strict: true, forceWeb: true },
  'AIVENTURE-GOOGLE-2026-12': { allowed: ALLOWED_AIVENTURE, max: 0, engines: SERP_ENGINES },
  'AIVENTURE-ROBOT-GOOGLE': { allowed: ALLOWED_ROBOT, max: 3000, engines: ['google', 'ai_mode', 'chatgpt'], engineMax: 3000, daily: true }
};
const enginesOf = (S) => S.engines || ENGINES;

const enc = new TextEncoder();
async function sha256(t) {
  const d = await crypto.subtle.digest('SHA-256', enc.encode(t));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const json = (o, status = 200) => new Response(JSON.stringify(o, null, 2), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });

let engineColumnReady = false;
async function ensureEngineColumn(env) {
  if (engineColumnReady || !env.AUDITDB) return;
  try { await env.AUDITDB.prepare('ALTER TABLE geo_probe_runs ADD COLUMN engine TEXT').run(); } catch (e) { /* column already exists */ }
  engineColumnReady = true;
}

async function used(env, study, engine = 'chatgpt') {
  if (!env.AUDITDB) return null;
  await ensureEngineColumn(env);
  const sql = engine === 'chatgpt'
    ? "SELECT COUNT(*) AS n FROM geo_probe_runs WHERE study = ? AND (engine IS NULL OR engine = 'chatgpt')"
    : 'SELECT COUNT(*) AS n FROM geo_probe_runs WHERE study = ? AND engine = ?';
  const st = engine === 'chatgpt' ? env.AUDITDB.prepare(sql).bind(study) : env.AUDITDB.prepare(sql).bind(study, engine);
  const r = await st.first();
  return r ? r.n : 0;
}
const capOf = (S, engine) => (engine === 'chatgpt' ? S.max : S.engineMax || OTHER_ENGINE_CAP);

async function timedFetch(url, init) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
  try { return await fetch(url, { ...init, signal: ac.signal }); } finally { clearTimeout(timer); }
}
const empty = () => ({ status: 'ERROR', model: null, response_id: null, usage: null, web_search_calls: 0, output_text: '', citations: [], error: null });

async function runChatGPT(env, question, web, forceWeb = false) {
  const out = empty();
  if (!env.OPENAI_API_KEY) { out.error = 'OPENAI_API_KEY not configured'; return out; }
  const payload = { model: env.OPENAI_MODEL || 'gpt-5.6-terra', input: question };
  if (web) payload.tools = [{ type: 'web_search', user_location: LOCATION }];
  if (forceWeb) payload.tool_choice = 'required';
  const r = await timedFetch('https://api.openai.com/v1/responses', {
    method: 'POST', headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
  });
  const data = await r.json().catch(() => null);
  if (!r.ok || !data) { out.error = `HTTP ${r.status}: ${JSON.stringify(data?.error || data || '').slice(0, 300)}`; return out; }
  out.status = 'OK'; out.model = data.model || null; out.response_id = data.id || null; out.usage = data.usage || null;
  const texts = [], cites = [];
  for (const item of data.output || []) {
    if (item.type === 'web_search_call' && (!forceWeb || item.status === 'completed')) out.web_search_calls++;
    if (item.type === 'message') for (const c of item.content || []) {
      if (c.type === 'output_text') {
        texts.push(c.text || '');
        for (const a of c.annotations || []) if (a.type === 'url_citation') cites.push({ url: a.url, title: a.title || '', answer_start: Number.isInteger(a.start_index) ? a.start_index : null, answer_end: Number.isInteger(a.end_index) ? a.end_index : null, answer_part: texts.length - 1 });
      }
    }
  }
  out.output_text = texts.join('\n'); out.citations = cites;
  if (forceWeb && (!out.web_search_calls || !out.output_text.trim() || !out.citations.length)) { out.status = 'PARTIAL'; out.error = 'Required completed web search, answer or citations missing; not eligible'; }
  return out;
}

async function runPerplexity(env, question) {
  const out = empty();
  if (!env.PERPLEXITY_API_KEY) { out.error = 'PERPLEXITY_API_KEY not configured'; return out; }
  const payload = {
    model: env.PERPLEXITY_MODEL || 'sonar-pro',
    messages: [{ role: 'user', content: question }],
    web_search_options: { user_location: { country: 'RO', city: 'Bucharest' } }
  };
  const r = await timedFetch('https://api.perplexity.ai/chat/completions', {
    method: 'POST', headers: { Authorization: `Bearer ${env.PERPLEXITY_API_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
  });
  const data = await r.json().catch(() => null);
  if (!r.ok || !data) { out.error = `HTTP ${r.status}: ${JSON.stringify(data?.error || data || '').slice(0, 300)}`; return out; }
  out.status = 'OK'; out.model = data.model || null; out.response_id = data.id || null; out.usage = data.usage || null;
  out.output_text = data.choices?.[0]?.message?.content || '';
  const results = Array.isArray(data.search_results) ? data.search_results : [];
  const urls = Array.isArray(data.citations) ? data.citations : results.map((s) => s.url);
  out.citations = urls.filter(Boolean).map((u) => ({ url: u, title: (results.find((s) => s.url === u) || {}).title || '' }));
  out.web_search_calls = out.citations.length ? 1 : 0;
  return out;
}

async function runGemini(env, question, web) {
  const out = empty();
  if (!env.GEMINI_API_KEY) { out.error = 'GEMINI_API_KEY not configured'; return out; }
  const model = env.GEMINI_MODEL || 'gemini-3.8-flash';
  const payload = { contents: [{ parts: [{ text: question }] }] };
  if (web) payload.tools = [{ google_search: {} }];
  const r = await timedFetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY }, body: JSON.stringify(payload)
  });
  const data = await r.json().catch(() => null);
  if (!r.ok || !data) { out.error = `HTTP ${r.status}: ${JSON.stringify(data?.error || data || '').slice(0, 300)}`; return out; }
  const cand = data.candidates?.[0] || {};
  out.status = 'OK'; out.model = data.modelVersion || model; out.response_id = data.responseId || null; out.usage = data.usageMetadata || null;
  out.output_text = (cand.content?.parts || []).map((p) => p.text || '').join('\n');
  const gm = cand.groundingMetadata || {};
  out.web_search_calls = (gm.webSearchQueries || []).length;
  // Gemini returns redirect links; the real domain is in `title`. Both are kept.
  out.citations = (gm.groundingChunks || []).filter((c) => c.web).map((c) => ({ url: c.web.uri || '', title: c.web.title || '', domain: c.web.domain || c.web.title || '' }));
  return out;
}

async function runClaude(env, question, web) {
  const out = empty();
  if (!env.ANTHROPIC_API_KEY) { out.error = 'ANTHROPIC_API_KEY not configured'; return out; }
  const payload = { model: env.ANTHROPIC_MODEL || 'claude-sonnet-5', max_tokens: 2048, messages: [{ role: 'user', content: question }] };
  if (web) payload.tools = [{ type: 'web_search_20250305', name: 'web_search', max_uses: 5, user_location: { type: 'approximate', city: 'Bucharest', country: 'RO', timezone: 'Europe/Bucharest' } }];
  const r = await timedFetch('https://api.anthropic.com/v1/messages', {
    method: 'POST', headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
  });
  const data = await r.json().catch(() => null);
  if (!r.ok || !data) { out.error = `HTTP ${r.status}: ${JSON.stringify(data?.error || data || '').slice(0, 300)}`; return out; }
  out.status = 'OK'; out.model = data.model || null; out.response_id = data.id || null; out.usage = data.usage || null;
  const texts = [], cites = [];
  for (const b of data.content || []) {
    if (b.type === 'server_tool_use') out.web_search_calls++;
    if (b.type === 'text') {
      texts.push(b.text || '');
      for (const c of b.citations || []) if (c.url) cites.push({ url: c.url, title: c.title || '' });
    }
  }
  out.output_text = texts.join('');
  const seen = new Set();
  out.citations = cites.filter((c) => (seen.has(c.url) ? false : seen.add(c.url)));
  return out;
}

// ---- Google Search, AI Overviews, AI Mode, Microsoft Copilot (through SerpApi) ----
async function serpGet(env, path, params) {
  const u = new URL('https://serpapi.com/' + path);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  u.searchParams.set('api_key', env.SERPAPI_KEY);
  try {
    const r = await timedFetch(u.toString(), {});
    const data = await r.json().catch(() => null);
    if (!r.ok || !data) return { error: `HTTP ${r.status}: ${String(data?.error || 'no JSON')}`.split(env.SERPAPI_KEY).join('***').slice(0, 300) };
    if (data.search_metadata?.status === 'Error') return { error: String(data.error || 'search failed').slice(0, 300) };
    return { data };
  } catch (e) {
    return { error: e?.name === 'AbortError' ? `TIMEOUT after ${TIMEOUT_MS / 1000}s` : 'network error' }; // never the message: it could hold the URL with the key
  }
}

// Only these fields leave this function: the account answer also holds the e-mail and the key.
async function serpQuota(env) {
  if (!env.SERPAPI_KEY) return { configured: false };
  const { data, error } = await serpGet(env, 'account.json', {});
  if (error) return { configured: true, error };
  return {
    configured: true, free_plan: Number(data.plan_monthly_price) === 0,
    per_month: data.searches_per_month ?? null, left: data.total_searches_left ?? null,
    renews: data.plan_renewal_date ?? null, last_hour: data.last_hour_searches ?? null, per_hour: data.account_rate_limit_per_hour ?? null
  };
}
function serpRefusal(q, engine) {
  if (!q.configured) return 'SERPAPI_KEY not configured';
  if (q.error) return `quota unknown, refusing to search: ${q.error}`;
  if (!q.free_plan) return 'the plan is not free: refusing to spend money';
  if (!Number.isFinite(q.left) || q.left < SERP_COST[engine] + SERP_RESERVE) return `free quota used up (left: ${q.left}, renews: ${q.renews})`;
  return null;
}

function blocksText(blocks) {
  const out = [];
  const cell = (c) => (c && typeof c === 'object' ? c.snippet || c.text || '' : String(c ?? ''));
  for (const b of blocks || []) {
    const line = [b.title, b.snippet].filter((x) => typeof x === 'string' && x).join(' ');
    if (line) out.push(line);
    if (Array.isArray(b.table)) for (const row of b.table) out.push((Array.isArray(row) ? row : [row]).map(cell).join(' | '));
    for (const k of ['list', 'text_blocks']) if (Array.isArray(b[k])) { const t = blocksText(b[k]); if (t) out.push(t); }
  }
  return out.join('\n');
}
const refs = (list) => (list || []).filter((x) => x.link).map((x) => ({ url: x.link, title: x.title || '', source: x.source || '' }));
const PLACE = { location: 'Bucharest,Bucharest,Romania', gl: 'ro', hl: 'ro', no_cache: 'true' };

async function runGoogle(env, question) {
  const out = empty();
  const a = await serpGet(env, 'search.json', { engine: 'google', google_domain: 'google.ro', q: question, ...PLACE });
  if (a.error) { out.error = a.error; return out; }
  let searches = 1, ov = a.data.ai_overview || null, state = ov ? 'present' : 'absent', note = null;
  if (ov?.page_token && !ov.text_blocks) { // the token lives about a minute: ask at once
    const b = await serpGet(env, 'search.json', { engine: 'google_ai_overview', page_token: ov.page_token, no_cache: 'true' });
    searches++;
    if (b.error) { state = 'unknown'; note = b.error; ov = null; } else ov = b.data.ai_overview || null;
  }
  if (state === 'present' && !blocksText(ov?.text_blocks)) { state = 'unknown'; note = String(ov?.error || 'AI Overview announced but returned without text').slice(0, 300); }
  out.status = state === 'unknown' ? 'PARTIAL' : 'OK'; out.error = note;
  out.model = 'google-search'; out.response_id = a.data.search_metadata?.id || null; out.web_search_calls = searches;
  out.output_text = state === 'present' ? blocksText(ov.text_blocks) : '';
  out.citations = state === 'present' ? refs(ov.references) : [];
  out.usage = { searches, ai_overview: state, organic: (a.data.organic_results || []).map((x) => ({ position: x.position, url: x.link, title: x.title || '' })) };
  return out;
}

async function runAnswerPage(env, question, engine) {
  const out = empty();
  const params = engine === 'ai_mode' ? { engine: 'google_ai_mode', q: question, ...PLACE } : { engine: 'bing_copilot', q: question, location: PLACE.location, no_cache: 'true' };
  const { data, error } = await serpGet(env, 'search.json', params);
  if (error) { out.error = error; return out; }
  out.model = params.engine; out.response_id = data.search_metadata?.id || null; out.web_search_calls = 1;
  out.output_text = blocksText(data.text_blocks) || data.reconstructed_markdown || '';
  const linksOnly = !out.output_text && (data.quick_results || []).length > 0;
  out.citations = refs(linksOnly ? data.quick_results : data.references);
  out.usage = { searches: 1, answer: out.output_text ? 'text' : linksOnly ? 'links_only' : 'unknown' };
  if (!out.output_text && !linksOnly) { out.status = 'PARTIAL'; out.error = String(data.error || 'empty answer').slice(0, 300); } else out.status = 'OK';
  return out;
}

export async function onRequestGet({ request, env }) {
  const q = new URL(request.url).searchParams.get('study');
  const describe = async (k, v) => {
    const per = {};
    for (const e of enginesOf(v)) per[e] = { calls_used: await used(env, k, e), max_calls: capOf(v, e) };
    return { allowed_questions: v.allowed.size, ...(per.chatgpt ? { calls_used: per.chatgpt.calls_used, max_calls: v.max } : {}), engines: per };
  };
  if (q && STUDIES[q]) return json({ service: 'geo-probe', version: VERSION, study: q, ...(await describe(q, STUDIES[q])), ...(STUDIES[q].daily ? { today: { run: todayRun(), questions: robotIds(todayRun()) } } : {}), ...(STUDIES[q].engines ? { free_quota: await serpQuota(env) } : {}) });
  const all = {};
  for (const [k, v] of Object.entries(STUDIES)) all[k] = await describe(k, v);
  const d = all[DEFAULT_STUDY];
  // v1.0 fields kept for the default study, plus the list of all studies
  return json({ service: 'geo-probe', version: VERSION, study: DEFAULT_STUDY, allowed_questions: d.allowed_questions, calls_used: d.calls_used, max_calls: d.max_calls, engines: ENGINES, studies: all });
}

export async function onRequestPost({ request, env }) {
  let body;
  try { body = await request.json(); } catch { return json({ error: 'Invalid JSON' }, 400); }
  const question = String(body.question || '');
  const mode = body.mode === 'B' ? 'B' : body.mode === 'A' ? 'A' : null;
  const run = Number.isInteger(body.run) ? body.run : null;
  const engine = body.engine == null ? 'chatgpt' : String(body.engine).toLowerCase();
  const STUDY = body.study == null ? DEFAULT_STUDY : String(body.study);
  const S = STUDIES[STUDY];
  if (!S) return json({ error: 'unknown study', studies: Object.keys(STUDIES) }, 400);
  if (!enginesOf(S).includes(engine)) return json({ error: 'unknown engine for this study', engines: enginesOf(S) }, 400);
  const serp = SERP_ENGINES.includes(engine);
  const tofChatGPT = STUDY === 'AIVENTURE-TOF15-2027-01' && engine === 'chatgpt';
  if (tofChatGPT && (mode !== 'B' || ![1, 2, 3].includes(run))) return json({ error: 'TOF15 ChatGPT: mode B, run 1–3 only' }, 400);
  if (!mode) return json({ error: "mode must be 'A' or 'B'" }, 400);
  if (engine === 'perplexity' && mode === 'A') return json({ error: 'perplexity always searches the web: use mode B' }, 400);
  if (serp && mode !== 'B') return json({ error: 'this engine always searches the web: use mode B' }, 400);
  if (S.daily && run !== todayRun()) return json({ error: 'run must be today, YYYYMMDD, Europe/Bucharest', today: todayRun() }, 400);
  if (serp && !S.daily && !(run >= 1 && run <= SERP_RUNS)) return json({ error: `run must be 1..${SERP_RUNS}` }, 400);
  const qhash = await sha256(question);
  const qid = S.allowed.get(qhash);
  if (!qid) return json({ error: 'question not in the frozen list', sha256: qhash }, 403);
  if (!env.AUDITDB) return json({ error: 'AUDITDB not bound; refusing to run without an evidence log' }, 503);
  if (S.strict && (mode !== 'B' || !(run >= 1 && run <= (serp ? 1 : 3)))) return json({ error: 'outside frozen commercial-75 protocol' }, 400);
  if ((await used(env, STUDY, engine)) >= capOf(S, engine)) return json({ error: 'study cap reached', study: STUDY, engine, max_calls: capOf(S, engine) }, 429);

  if (S.daily) {
    if (mode !== 'B') return json({ error: 'this study uses mode B only' }, 400);
    if (!robotIds(run).includes(qid)) return json({ error: 'not a question of today', question_id: qid, today: robotIds(run) }, 400);
    const row = await env.AUDITDB.prepare("SELECT COUNT(*) AS n, SUM(CASE WHEN status = 'OK' THEN 1 ELSE 0 END) AS good FROM geo_probe_runs WHERE study = ? AND engine = ? AND question_id = ? AND run = ?").bind(STUDY, engine, qid, run).first();
    if (row?.good) return json({ error: 'already measured', study: STUDY, engine, question_id: qid, run }, 409);
    if ((row?.n || 0) >= 2) return json({ error: 'two attempts already made today', question_id: qid }, 429);
    if (engine === 'chatgpt') {
      const month = Math.floor(run / 100) * 100;
      const m = await env.AUDITDB.prepare("SELECT COUNT(*) AS n FROM geo_probe_runs WHERE study = ? AND engine = 'chatgpt' AND run BETWEEN ? AND ?").bind(STUDY, month, month + 99).first();
      if ((m?.n || 0) >= ROBOT_CHATGPT_PER_MONTH) return json({ error: 'monthly ChatGPT limit reached', max_per_month: ROBOT_CHATGPT_PER_MONTH }, 429);
    }
  }

  if (S.perStage) {
    if (mode !== 'B') return json({ error: 'this study uses mode B only' }, 400);
    if (!(run >= 1 && run <= 30 && ((run - 1) % 10) < S.perStage[qid])) return json({ error: 'run outside the protocol', question_id: qid }, 400);
    const ok = await env.AUDITDB.prepare("SELECT id FROM geo_probe_runs WHERE study = ? AND engine = ? AND question_id = ? AND run = ? AND status = 'OK' LIMIT 1").bind(STUDY, engine, qid, run).first();
    if (ok) return json({ error: 'already measured', study: STUDY, engine, question_id: qid, run }, 409);
  }

  if (serp) {
    const done = await env.AUDITDB.prepare("SELECT id FROM geo_probe_runs WHERE study = ? AND engine = ? AND question_id = ? AND run = ? AND status = 'OK' LIMIT 1").bind(STUDY, engine, qid, run).first();
    if (done) return json({ error: 'already measured', study: STUDY, engine, question_id: qid, run }, 409);
    const stop = serpRefusal(await serpQuota(env), engine);
    if (stop) return json({ error: stop, study: STUDY, engine }, 429);
  }

  if (S.strict || tofChatGPT) {
    await env.AUDITDB.prepare("CREATE TABLE IF NOT EXISTS commercial75_claims (study TEXT, engine TEXT, question_id TEXT, run INTEGER, claimed TEXT DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(study,engine,question_id,run))").run();
    const claim = await env.AUDITDB.prepare("INSERT OR IGNORE INTO commercial75_claims (study,engine,question_id,run) VALUES (?,?,?,?)").bind(STUDY,engine,qid,run).run();
    if (!claim.meta?.changes) return json({ error: 'already reserved; do not silently repeat billable call', question_id: qid, run }, 409);
  }
  const web = mode === 'B';
  const t0 = Date.now();
  let out;
  try {
    if (engine === 'google') out = await runGoogle(env, question);
    else if (serp) out = await runAnswerPage(env, question, engine);
    else if (engine === 'chatgpt') out = await runChatGPT(env, question, web, S.forceWeb === true);
    else if (engine === 'perplexity') out = await runPerplexity(env, question);
    else if (engine === 'gemini') out = await runGemini(env, question, web);
    else out = await runClaude(env, question, web);
  } catch (e) {
    out = empty();
    out.error = e?.name === 'AbortError' ? `TIMEOUT after ${TIMEOUT_MS / 1000}s` : String(e?.message || e);
  }
  out.duration_ms = Date.now() - t0;

  await env.AUDITDB.prepare(`INSERT INTO geo_probe_runs (created, study, question_id, question_sha256, mode, run, status, model, response_id, duration_ms, usage, web_search_calls, output_text, citations, error, engine)
    VALUES (datetime('now'), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(STUDY, qid, qhash, mode, run, out.status, out.model, out.response_id, out.duration_ms, JSON.stringify(out.usage), out.web_search_calls, out.output_text, JSON.stringify(out.citations), out.error, engine).run();

  return json({ study: STUDY, engine, question_id: qid, question_sha256: qhash, mode, run, ...out }, 200); // always 200: Cloudflare replaces 502 bodies with its own page, hiding the real error
}

// Folosită și de /api/audit-ai (auditul gratuit). Fără efect asupra studiilor.
export { runChatGPT };
