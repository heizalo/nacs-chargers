# "Turn any website into an API" tools vs EV price blockers (2026-12-27)
Vetting note (hashes, licences, grep results): ~/notes/vetting/website-to-api-2026-12-27.md
Worker did not touch tesla/. Read tesla/capture/ (in progress by another worker; cdp.py, web_capture.py, analyze.py present, eb_capture.py empty).

## 1. What is popular, and what each one really does
```
Tool             Stars   Licence   What it does                         Bucket
---------------  ------  --------  -----------------------------------  ---------------------------
Pomerado         1,971   MIT       LLM agent drives Chromium, writes    LLM-extraction/agent
 (Pomerado/        179   (YC F26)  a replayable script per site; needs  (builds scripts; replays
  pomerado)      forks             OPENAI_API_KEY; Cloud is the biz     site actions, not traffic)
Firecrawl      224,535   AGPL-3.0  hosted/self-host crawler -> markdown crawl-to-markdown
Crawl4AI        89,487   Apache-2  local crawler -> markdown, can       crawl-to-markdown
                                   record network requests
ScrapeGraphAI   33,250   MIT       LLM picks fields from a page         LLM-extraction
Jina Reader     12,359   Apache-2  r.jina.ai/<url> -> markdown (hosted) crawl-to-markdown
Neo (4ier/neo)     757   none      Chrome extension records fetch/XHR,  traffic capture + replay
                                   makes schema, replays in tab
Awesome-Website-To-API  12 MIT     link list                            n/a
```
Which one is "the hype": by trend, Pomerado (0 -> ~2k stars in 12 weeks, several releases a day, "any website into an API/MCP" is its tagline). By raw popularity Firecrawl is far bigger (224k) but it is a markdown crawler. The PlatoTheOne/... URL is a 0-star mirror. I did not find or watch the video, so "the one in Sol's video" is an inference.
Bot walls: none of the three buckets beats them. Only capture+replay (Neo, or our own capture kit) helps, and only for finding hidden JSON endpoints, after a real browser session already got through.

## 2. Test (Crawl4AI 0.9.7 only; Pomerado needs a paid OpenAI key so not run; Neo not installed: unlicensed, stale, needs Sol's browser)
12 page loads total, 3.5 s gap, one host each; nothing logged in; no stealth flags.
```
Target                              HTTP  Price data?             Got past wall?       What it did
----------------------------------  ----  ----------------------  -------------------  -----------------------------
evcs.com/plans/pay-as-you-go (ctl)  200   YES: 0.69/0.65/0.49 kWh no wall to pass      Headless Chromium -> markdown
electrifyamerica.com/locate-charger 200   no (107 KB markdown of  no wall on this page  Rendered shell. Network capture
                                          nav/footer, no prices)  (map data call is    listed api-prod.electrifyamerica
                                                                  separate)            .com/v2/locations and S3
                                                                                       locations.json (already known:
                                                                                       signed creds, no prices)
evgo.com/find-a-charger             200   no (33 KB cookie banner no wall shown to     Rendered shell. Capture showed
                                          + shell)                this headless load   no station-data call; the map
                                                                  but map data never   data did not load. Did NOT get
                                                                  loaded               station/price data.
francisenergy.com/for-drivers       200   no price figures        nothing to pass      Markdown of marketing page
ford.com/support/.../cost-to-charge 403   no                      NO: Akamai Access    Detector flagged "Akamai block";
                                                                  Denied               printed an upsell for its Cloud
```
Under the hood: it is Playwright Chromium + HTML->markdown; `capture_network_requests=True` logs every request with type, which is how EA's endpoints surfaced. It never bypassed anything and added no prices we lacked (EVCS table was already read via Obscura).
Note: the 403 page tells you to use paid "Crawl4AI Cloud"; that is an upsell, not something we tested or want.

## 3. Verdict
- "Is this really popular and can we get data from websites directly?" Popular: yes (Firecrawl/Crawl4AI huge; Pomerado fast-rising, backed by YC). "Any website into an API": marketing. They read pages a normal browser can read; they do not get through Akamai/Vercel/signed-URL walls, and our run confirmed Ford is still blocked.
- Adds over Obscura + the price_sources framework: nothing new for prices. Crawl4AI = a second headless browser with markdown output; Obscura already does that. Not worth adopting.
- Pomerado: skip for now (paid OpenAI key, sends pages/credentials to OpenAI, builds logged-in site scripts). Only interesting later if Sol wants an agent that logs into his OWN EVgo/EA account and reads in-app prices; that would be his login, his decision, and costs API money.
- Capture/replay is the one useful idea, and we already have it: tesla/capture/ (CDP, stdlib-only, no third-party code). Neo is worse for us: no licence, 8 months stale, opaque prebuilt bundle, runs inside Sol's everyday browser with all his sessions. Recommended use of capture, one-time: Sol opens the EA or EVgo site (or in-app web view) in his own logged-in browser with the capture kit attached, clicks one station's price, and we keep only the JSON endpoint URL and response shape (strip cookies/tokens) to see whether prices come from a replayable GET. If it needs signed/short-lived tokens or his session, that is a no-go for the shared Worker.
- Net: EVgo, EA, Ford/Francis price blockers remain; none of these tools changes that.
Files: this spike; ~/notes/vetting/website-to-api-2026-12-27.md. Installed only under ~/.hermes/cache/scratch/w2api/ (venv v/, pw/, c4home/, run.py, xhr.py).
