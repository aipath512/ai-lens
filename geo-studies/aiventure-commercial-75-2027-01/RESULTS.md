# AIVENTURE-COMMERCIAL-75-2027-01 — results

225/225 OpenAI (gpt-5.6-terra, web search) + 75/75 Google AI Mode via SerpAPI; 300/300 OK. 1,280 citation occurrences, 614 URLs after stripping utm parameters. 4,800 firm-response observations. 75 unbranded questions copied verbatim; 25 per TOF/MOF/BOF, assignment documented. Result is a controlled observation, not causal ranking or recommendation guarantee.

## Nominal mentions and own-domain citations

| Firm | OpenAI mentions /225 | OpenAI own-domain citations /225 | AI Mode mentions /75 | AI Mode own-domain citations /75 |
|---|---:|---:|---:|---:|
| EkoGroup | 3 | 3 | 0 | 0 |
| Fujix | 1 | 0 | 0 | 1 |
| Limitless | 7 | 1 | 7 | 4 |
| DASEO | 8 | 8 | 0 | 0 |
| Carpathian | 5 | 5 | 0 | 0 |
| Digital Space | 0 | 0 | 0 | 0 |
| gr.AI | 15 | 8 | 8 | 9 |
| SalesUp | 1 | 1 | 0 | 0 |
| Websem | 41 | 38 | 4 | 5 |
| AI Engine Optim | 6 | 1 | 2 | 0 |
| Pronet | 4 | 3 | 0 | 0 |
| Arteum | 8 | 12 | 1 | 6 |
| The Markers | 7 | 1 | 0 | 1 |
| Citabil | 7 | 2 | 0 | 0 |
| Agenția de Creație | 0 | 0 | 0 | 0 |
| AiVenture | 23 | 40 | 12 | 17 |

## Manually reviewed commercial questions

| Question | Run 1 | Run 2 | Run 3 |
|---|---|---|---|
| BOF02: Ce agenție GEO din România îmi recomanzi? | Websem first; gr.AI alternative | TargetWeb first; Websem/gr.AI alternatives | Websem first; gr.AI alternative |
| BOF12: Îmi recomanzi o agenție GEO în România? | Websem first; AiVenture budget alternative | Upswing first; AiVenture budget alternative | Websem first; AiVenture budget alternative |
| BOF08: Ce agenție GEO îmi recomanzi pentru un buget de 500 lei? | Outglow first; AiVenture alternative #2 | AiVenture first | AiVenture first |
| BOF03 and BOF22: free visibility audit/check in Romania | No AiVenture in either response | No AiVenture in either response | No AiVenture in either response |

## Observed sources with independently checked page locations

- Websem, /servicii/geo, HTML line 33, col 995: published five DOI studies and data. Cited for BOF02 run 1; the same page cited on BOF02 runs 2 and 3.
- gr.AI, AGERPRES OTS /ots/x--661720: HTML line 447 (founding year), 449 (services and Wikidata). Cited with gr.AI specifically in BOF02 run 1, BOF12 runs 1 and 3 and BOF24 run 1. BOF02 runs 2 and 3 cite gr-ai.ro/ai directly.
- Arteum, /optimizare-geo, Cloudflare-rendered HTML line 78, col 14966: audit starts at 400 EUR. Direct initial HTTP 503 retained.
- AiVenture, /servicii-geo/, HTML line 233: audit description and 390 lei in adjacent text nodes (columns 1650–1694); cited on BOF08 all three runs.
- Free offer discovery: OMNIFLUX /audit-gratuit/ cited in BOF03 all three, NORTHFORM /audit-gratuit/ led run 2. Private Brands, GOAI and Ahrefs were leading entries in BOF22 runs 1, 2 and 3 respectively. Source snapshots in free_offer_sources.json; some pages could not be verified.

## Interpretation and caveats

A citation does not imply a nominal mention or a recommendation. Automatic RECOMMENDATION_CANDIDATE is a conservative heuristic, not validated full semantic classification. Manually reviewed examples above are firm recommendations where the response explicitly states the choice. The study also retrieves vendors outside the fixed comparison panel, e.g. TargetWeb, Outglow, Upswing and OMNIFLUX; no forced shortlist. Source-page lexical candidates are independent and do not establish that the model used those lines. HTML line and column are snapshot-specific. Some pages return errors, marked UNKNOWN. 75 AI Mode observations (not 225) because remaining SerpAPI free quota was 200 before the experiment. No paid plan upgrade. No changes were made to AiVenture marketing pages or competitors. No causal effect percentage can be inferred.

## Reproduction

raw/ contains all 300 records in original completion order; analysis data are split by engine and stage. Re-run analysis: python analyze.py. Re-fetch source pages: python analyze.py --fetch (new snapshots may differ). Site-side retrieval: python site_scan.py. Inputs and SHA-256 per question in input.json. D1 journal via geo-probe version 1.12.0.
