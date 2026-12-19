"""Fichier distant en lecture seule, accédé par requêtes HTTP Range (seekable)."""
import io, urllib.request, os

class HTTPRangeFile(io.RawIOBase):
    def __init__(self, url, size, block=1 << 20):
        self.url, self.size, self.pos, self.block = url, size, 0, block
        self.cache = {}
        self.fetched = 0
    def readable(self): return True
    def seekable(self): return True
    def tell(self): return self.pos
    def seek(self, off, whence=0):
        if whence == 0: self.pos = off
        elif whence == 1: self.pos += off
        else: self.pos = self.size + off
        return self.pos
    def _get_block(self, i):
        if i in self.cache: return self.cache[i]
        a = i * self.block; b = min(self.size, a + self.block) - 1
        req = urllib.request.Request(self.url, headers={"Range": f"bytes={a}-{b}"})
        with urllib.request.urlopen(req, timeout=120) as r:
            data = r.read()
        self.fetched += len(data)
        if len(self.cache) > 64: self.cache.pop(next(iter(self.cache)))
        self.cache[i] = data
        return data
    def read(self, n=-1):
        if n is None or n < 0: n = self.size - self.pos
        n = max(0, min(n, self.size - self.pos))
        out = bytearray()
        while n > 0:
            i, o = divmod(self.pos, self.block)
            blk = self._get_block(i)
            chunk = blk[o:o + n]
            if not chunk: break
            out += chunk; self.pos += len(chunk); n -= len(chunk)
        return bytes(out)
    def readinto(self, b):
        d = self.read(len(b)); b[:len(d)] = d; return len(d)
