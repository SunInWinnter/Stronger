"""Robust downloader for raw.githubusercontent / github raw files.

Windows curl in this environment intermittently fails TLS (exit 35). Python's
urllib with a modern OpenSSL build works reliably, so use it as the primary
fetcher and fall back to curl --tlsv1.3.
"""
import os
import ssl
import sys
import urllib.request
import urllib.error

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36"

CTX = ssl.create_default_context()
CTX.set_alpn_protocols(["http/1.1"])


def fetch(url, dest, referer=None, timeout=120):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "*/*"})
    if referer:
        req.add_header("Referer", referer)
    os.makedirs(os.path.dirname(dest) or ".", exist_ok=True)
    last = None
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, context=CTX, timeout=timeout) as r:
                data = r.read()
            with open(dest, "wb") as f:
                f.write(data)
            print(f"OK  {len(data):>10,}  {url}")
            return True
        except Exception as e:  # noqa: BLE001
            last = e
            print(f"  retry {attempt+1}/4 failed: {e}")
    print(f"FAIL {url}: {last}")
    return False


if __name__ == "__main__":
    ok = fetch(sys.argv[1], sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else None)
    sys.exit(0 if ok else 1)
