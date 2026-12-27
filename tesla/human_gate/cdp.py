"""Minimal stdlib CDP websocket client (text frames, client-masked)."""
import base64, json, os, socket, struct


class CDP:
    def __init__(self, port, timeout=30):
        self.s = socket.create_connection(("127.0.0.1", port), timeout=timeout)
        key = base64.b64encode(os.urandom(16)).decode()
        self.s.sendall(("GET /devtools/browser HTTP/1.1\r\nHost: 127.0.0.1:%d\r\nUpgrade: websocket\r\n"
                        "Connection: Upgrade\r\nSec-WebSocket-Key: %s\r\nSec-WebSocket-Version: 13\r\n\r\n"
                        % (port, key)).encode())
        buf = b""
        while b"\r\n\r\n" not in buf:
            c = self.s.recv(4096)
            if not c:
                raise ConnectionError("ws handshake failed")
            buf += c
        if b" 101 " not in buf.split(b"\r\n")[0]:
            raise ConnectionError(buf[:100])
        self.buf = buf.split(b"\r\n\r\n", 1)[1]
        self.n = 0
        self.session = None

    def _read(self, n):
        while len(self.buf) < n:
            c = self.s.recv(65536)
            if not c:
                raise ConnectionError("closed")
            self.buf += c
        r, self.buf = self.buf[:n], self.buf[n:]
        return r

    def _recv(self):
        msg = b""
        while True:
            b1, b2 = self._read(2)
            ln = b2 & 0x7F
            if ln == 126: ln = struct.unpack(">H", self._read(2))[0]
            elif ln == 127: ln = struct.unpack(">Q", self._read(8))[0]
            data = self._read(ln)
            op = b1 & 0x0F
            if op == 8: raise ConnectionError("ws closed")
            if op in (9, 10): continue
            msg += data
            if b1 & 0x80: return json.loads(msg)

    def send(self, method, **params):
        self.n += 1
        m = {"id": self.n, "method": method, "params": params}
        if self.session: m["sessionId"] = self.session
        d = json.dumps(m).encode()
        mask = os.urandom(4)
        h = b"\x81"
        if len(d) < 126: h += bytes([0x80 | len(d)])
        elif len(d) < 65536: h += bytes([0x80 | 126]) + struct.pack(">H", len(d))
        else: h += bytes([0x80 | 127]) + struct.pack(">Q", len(d))
        self.s.sendall(h + mask + bytes(b ^ mask[i % 4] for i, b in enumerate(d)))
        while True:
            r = self._recv()
            if r.get("id") == self.n:
                if "error" in r: raise RuntimeError("%s: %s" % (method, r["error"]))
                return r.get("result", {})

    def attach(self, url):
        t = self.send("Target.createTarget", url=url)["targetId"]
        self.session = self.send("Target.attachToTarget", targetId=t, flatten=True)["sessionId"]

    def eval(self, expr):
        r = self.send("Runtime.evaluate", expression=expr, returnByValue=True)
        return r.get("result", {}).get("value")
