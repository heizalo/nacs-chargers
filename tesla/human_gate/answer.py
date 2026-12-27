#!/usr/bin/env python3
"""answer.py x y | skip  -> writes ~/.hermes/state/nacs_gate/answer.json for the waiting gate."""
import json, os, sys
STATE = os.environ.get("NACS_GATE_STATE", os.path.expanduser("~/.hermes/state/nacs_gate"))


def write(args):
    if args == ["skip"]:
        a = {"action": "skip"}
    elif len(args) == 2 and all(s.replace(".", "", 1).isdigit() for s in args):
        a = {"x": float(args[0]), "y": float(args[1])}
    else:
        raise ValueError("usage: x y | skip")
    os.makedirs(STATE, exist_ok=True)
    tmp = STATE + "/answer.json.tmp"
    json.dump(a, open(tmp, "w")); os.replace(tmp, STATE + "/answer.json")
    return a


if __name__ == "__main__":
    try:
        print(json.dumps(write(sys.argv[1:])))
    except ValueError as e:
        sys.exit(str(e))
