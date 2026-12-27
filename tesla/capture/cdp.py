"""Tiny stdlib-only CDP websocket client (no pip installs)."""
import base64, json, os, socket, struct, urllib.request
from urllib.parse import urlparse


class WS:
    def __init__(self, url, timeout=1.0):
        u = urlparse(url)
        self.s = socket.create_connection((u.hostname, u.port or 80), timeout=10)
        key = base64.b64encode(os.urandom(16)).decode()
        path = u.path + (("?" + u.query) if u.query else "")
        self.s.sendall((f"GET {path} HTTP/1.1\r\nHost: {u.hostname}:{u.port}\r\nUpgrade: websocket\r\n"
                        f"Connection: Upgrade\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n").encode())
        buf = b""
        while b"\r\n\r\n" not in buf:
            buf += self.s.recv(1)
        if b" 101 " not in buf.split(b"\r\n")[0]:
            raise RuntimeError("websocket handshake failed: " + buf[:80].decode(errors="replace"))
        self.s.settimeout(timeout)
        self.buf = b""

    def send(self, obj):
        data = json.dumps(obj).encode()
        hdr = bytearray([0x81])
        n = len(data)
        if n < 126: hdr.append(0x80 | n)
        elif n < 65536: hdr += bytes([0x80 | 126]) + struct.pack(">H", n)
        else: hdr += bytes([0x80 | 127]) + struct.pack(">Q", n)
        mask = os.urandom(4)
        self.s.sendall(bytes(hdr) + mask + bytes(b ^ mask[i % 4] for i, b in enumerate(data)))

    def _need(self, n):
        while len(self.buf) < n:
            c = self.s.recv(65536)
            if not c: raise EOFError("closed")
            self.buf += c
        out, self.buf = self.buf[:n], self.buf[n:]
        return out

    def recv(self):
        """Return one JSON message, or None on timeout."""
        msg = b""
        while True:
            try:
                b1, b2 = self._need(2)
            except socket.timeout:
                return None
            op, ln = b1 & 0x0F, b2 & 0x7F
            if ln == 126: ln = struct.unpack(">H", self._need(2))[0]
            elif ln == 127: ln = struct.unpack(">Q", self._need(8))[0]
            self.s.settimeout(30)
            payload = self._need(ln)
            self.s.settimeout(1.0)
            if op == 8: raise EOFError("closed")
            if op == 9: continue
            msg += payload
            if b1 & 0x80:
                return json.loads(msg) if msg else None

    def close(self):
        try: self.s.close()
        except Exception: pass


def browser_ws(port):
    with urllib.request.urlopen(f"http://127.0.0.1:{port}/json/version", timeout=5) as r:
        return json.load(r)["webSocketDebuggerUrl"]
