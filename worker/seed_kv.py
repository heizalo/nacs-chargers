#!/usr/bin/env python3
"""Seed Worker KV 'tokens' from ~/.secrets/tesla/tokens.json (never prints secrets)."""
import json, os, subprocess, tempfile
t = json.load(open(os.path.expanduser('~/.secrets/tesla/tokens.json')))
d = {'access_token': t['access_token'], 'refresh_token': t['refresh_token'],
     'expires_at': int((t['saved_at'] + t['expires_in']) * 1000)}
fd, p = tempfile.mkstemp(suffix='.json', dir=os.environ.get('TMPDIR'))
try:
    with os.fdopen(fd, 'w') as f: json.dump(d, f)
    r = subprocess.run(['npx', '-y', 'wrangler', 'kv', 'key', 'put', '--binding', 'TOKENS', '--remote', 'tokens', '--path', p],
                       cwd=os.path.dirname(os.path.abspath(__file__)), capture_output=True, text=True)
    print('seed exit', r.returncode); print(r.stdout[-300:].replace(d['refresh_token'], '<x>')); print(r.stderr[-300:].replace(d['refresh_token'], '<x>'))
finally:
    os.remove(p)
