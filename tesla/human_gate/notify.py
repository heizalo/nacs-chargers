#!/usr/bin/env python3
"""Cron (no-agent) job body. If pending.png exists, needs a human and was not yet sent,
send it to Sol's Telegram DM (sendPhoto; cron's text relay cannot carry images).
--dry-run prints the message instead of posting. Sends ONLY photo + host + instruction."""
import json, os, sys, urllib.parse, urllib.request, uuid

STATE = os.environ.get("NACS_GATE_STATE", os.path.expanduser("~/.hermes/state/nacs_gate"))
CHAT_ID = "7931093818"  # Sol's DM (same as cleanlink plugin / kairos cron)
ENV = os.path.expanduser("~/.hermes/.env")


def message(p):
    return "Bot check on %s. Reply: /gate x y (tap the checkbox position from the grid) or /gate skip" % p["host"]


def token():
    t = ""
    for line in open(ENV, errors="replace"):
        if line.startswith("TELEGRAM_BOT_TOKEN"):
            t = line.partition("=")[2].strip().strip("'\"") or t
    return os.environ.get("TELEGRAM_BOT_TOKEN") or t


def send_photo(path, caption):
    b = uuid.uuid4().hex
    parts = []
    for k, v in (("chat_id", CHAT_ID), ("caption", caption)):
        parts.append(('--%s\r\nContent-Disposition: form-data; name="%s"\r\n\r\n%s\r\n' % (b, k, v)).encode())
    parts.append(('--%s\r\nContent-Disposition: form-data; name="photo"; filename="gate.png"\r\n'
                  'Content-Type: image/png\r\n\r\n' % b).encode() + open(path, "rb").read() + b"\r\n")
    parts.append(("--%s--\r\n" % b).encode())
    req = urllib.request.Request("https://api.telegram.org/bot%s/sendPhoto" % token(), data=b"".join(parts),
                                 headers={"Content-Type": "multipart/form-data; boundary=" + b})
    return json.load(urllib.request.urlopen(req, timeout=30))


def main(dry=False):
    png, pj, sent = STATE + "/pending.png", STATE + "/pending.json", STATE + "/pending.sent"
    if not (os.path.exists(png) and os.path.exists(pj)):
        return 0
    p = json.load(open(pj))
    if not p.get("needs_human"):
        return 0
    if os.path.exists(sent) and open(sent).read().strip() == str(p["ts"]):
        return 0
    if dry:
        print("PHOTO: %s\n%s" % (png, message(p)))
        return 0
    r = send_photo(png, message(p))
    if not r.get("ok"):
        sys.exit("notify: send failed: %s" % r.get("description"))
    open(sent, "w").write(str(p["ts"]))
    return 0


if __name__ == "__main__":
    sys.exit(main("--dry-run" in sys.argv))
