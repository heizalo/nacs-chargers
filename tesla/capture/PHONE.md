# Phone mode: record the EVgo / EA app with mitmproxy (≈10 min)

Needs: Mac and iPhone on the **same Wi-Fi**. mitmproxy 12.3.2 is already installed (`~/.local/bin/mitmdump`;
vetting note `~/notes/vetting/mitmproxy-2026-12-27.md`). Only traffic to evgo / electrifyamerica hosts is
decrypted and recorded; everything else passes through untouched. Authorization/Cookie/Set-Cookie values are never saved.

## 1. Start the proxy on the Mac
```bash
cd /Users/sol/nacs-chargers/tesla/capture && unset PYTHONPATH
ipconfig getifaddr en0          # your Mac's Wi-Fi IP, e.g. 192.168.1.23 (use en1 if blank)
mitmdump --listen-port 8080 --allow-hosts 'evgo|electrifyamerica|electrify-america' -s mitm_addon.py
```
If macOS asks to allow incoming connections, click Allow.

## 2. Point the iPhone at it
Settings → Wi-Fi → (i) next to your network → **Configure Proxy → Manual** → Server = the Mac IP, Port = `8080` → Save.

## 3. Install + trust the mitmproxy CA on the phone
1. In **Safari** open `http://mitm.it` → tap *Apple* → Allow the profile download.
2. Settings → **Profile Downloaded** (top of Settings) → Install → passcode → Install.
3. Settings → General → About → **Certificate Trust Settings** → switch **mitmproxy** ON.

## 4. Record
Open the **EVgo** app (then separately EA), log in if needed, tap a station so the price shows, tap two or three more.
Watch the Mac terminal: lines like `[capture] 200 GET api.evgo.com/... $` mean price fields were seen.
Ctrl-C when done. The file is `tesla/capture/out/<timestamp>-phone.jsonl`.

## 5. Clean up (do this even if it failed)
1. iPhone: Settings → Wi-Fi → (i) → Configure Proxy → **Off**.
2. iPhone: Settings → General → VPN & Device Management → **mitmproxy → Remove Profile**.
3. Mac (optional, removes the CA private key): `rm -r ~/.mitmproxy`

## 6. Analyse
```bash
python3 analyze.py out/<timestamp>-phone.jsonl
```
Send back the **jsonl path**.

## If nothing shows up
- **Certificate pinning** (the app checks the server cert itself, so it refuses mitmproxy). Signs: the app says
  offline/“can't connect”/spins forever only while the proxy is on and works when it's off; the Mac terminal
  shows `[capture] TLS rejected by app for <host>`; the jsonl contains `tls_failed_client` lines; no records.
  There is no clean workaround without jailbreaking/patching the app — **then only web mode (README §A) is available.**
- If the CA is simply not trusted yet, you get the same TLS lines — recheck step 3.3 first.
- Terminal says `0 matches. Other hosts seen: …`: the API lives on a differently-named host. Re-run with
  `--set capture_hosts=hostA|hostB` and drop `--allow-hosts` (or widen it to the same regex).
