import json, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import trip_summary as ts
t = json.load(open(Path(__file__).parent / "fixtures/trip_ended.json"))
S, R, SM = t["sessions"], t["receipts"], t["samples"]
rows, miles, *_ = ts.build(t, S, SM, R)
a, b = rows
assert a["tel_kwh"] == 37.2 and a["tel_usd"] == 17.5 and a["rec"]["total"] == 18.9 and a["mins"] == 22
assert "receipt 8% higher than telemetry ($) — check rate" in a["verdict"], a["verdict"]
assert b["tel_kwh"] is None and b["rec"] is None and b["mins"] == 18 and "no telemetry session" in b["verdict"] and "no receipt yet" in b["verdict"]
assert miles == 243.6
out = ts.render(t, S, SM, R); assert "n/a" in out and "Estimate" in out and "Telemetry" in out and "Receipt" in out
# session 400 m away must not match (300 m rule); receipt 200 m away must not match (150 m rule, other network)
S2 = [dict(S[0], lat=46.8736)]; assert ts.build(t, S2, [], [])[0][0]["tel_kwh"] is None
R2 = [dict(R[0], lat=46.8720, network="X")]; assert ts.build(t, S, [], R2)[0][0]["rec"] is None
# matches when within 5%
R3 = [dict(R[0], total=17.8)]; assert ts.build(t, S, [], R3)[0][0]["verdict"] == "matches"
# no $ telemetry -> compare kWh
S4 = [{k: v for k, v in S[0].items() if k != "cost"}]; assert "matches" == ts.build(t, S4, [], R)[0][0]["verdict"]
au = ts.audit(S, R, t, now=t["now"]); print(au)
assert "2 sessions, 2 receipts" in au and "2 pairs" in au
print("trip_summary tests OK")
