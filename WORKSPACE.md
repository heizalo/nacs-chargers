# nacs-chargers — non-Tesla NACS fast chargers for a Tesla (Sol, 2026-12-03)
Goal: web app the Tesla's browser opens; shows nearby NON-Tesla DC fast chargers with NACS plugs,
open/closed, stall availability and $/kWh where obtainable; "Navigate" from the car's own location.
Rules: ponytail (smallest complete change), no secrets in git (.env only), no paid APIs without Sol's OK,
commit prefix TASK:. Workers write handoff/<Name>.md and append handoff/INBOX.md. Head owns STATUS.md.
Layout: spikes/ (throwaway probes + raw JSON evidence), app/ (later), evidence/.
