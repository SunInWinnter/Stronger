"""Parallel GIF downloader with mirror fallback + integrity check.

Mirrors, in order:
  1. https://ghproxy.net/https://raw.githubusercontent.com/<path>
  2. https://gh-proxy.com/https://raw.githubusercontent.com/<path>

raw.githubusercontent.com itself is unreachable from this host (TLS reset),
and cdn.jsdelivr.net 301-redirects to it, so the proxy mirrors are required.

Usage:
    python scripts/fetch_gifs.py <listfile.txt> <outdir> [--workers 12]
"""
import argparse
import os
import ssl
import sys
import threading
import time
import urllib.request

UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")
CTX = ssl.create_default_context()
CTX.set_alpn_protocols(["http/1.1"])

MIRRORS = [
    "https://ghproxy.net/https://raw.githubusercontent.com/{p}",
    "https://gh-proxy.com/https://raw.githubusercontent.com/{p}",
]
REPO = "hasaneyldrm/exercises-dataset/main/videos/"

_lock = threading.Lock()
_done = [0, 0]


def log(msg):
    with _lock:
        print(msg, flush=True)


def valid_gif(path):
    """Cheap header check for GIF89a/87a."""
    try:
        with open(path, "rb") as f:
            head = f.read(6)
        return head[:3] == b"GIF"
    except OSError:
        return False


def fetch_one(name, outdir, tries=6):
    dest = os.path.join(outdir, name)
    if os.path.exists(dest) and valid_gif(dest) and os.path.getsize(dest) > 1000:
        with _lock:
            _done[1] += 1
        return True
    rel = REPO + name
    for attempt in range(tries):
        for tmpl in MIRRORS:
            url = tmpl.format(p=rel)
            try:
                req = urllib.request.Request(url, headers={"User-Agent": UA})
                with urllib.request.urlopen(req, context=CTX, timeout=90) as r:
                    data = r.read()
                if len(data) > 1000 and data[:3] == b"GIF":
                    with open(dest, "wb") as f:
                        f.write(data)
                    with _lock:
                        _done[0] += 1
                        _done[1] += 1
                    return True
            except Exception as e:  # noqa: BLE001
                last = e
                time.sleep(0.4 * (attempt + 1))
        if attempt < tries - 1:
            time.sleep(1.0 + attempt)
    with _lock:
        _done[1] += 1
        print(f"  FAIL {name}: {last}", flush=True)
    return False


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("listfile")
    ap.add_argument("outdir")
    ap.add_argument("--workers", type=int, default=12)
    args = ap.parse_args()
    os.makedirs(args.outdir, exist_ok=True)
    names = [ln.strip() for ln in open(args.listfile, encoding="utf-8") if ln.strip()]
    print(f"downloading {len(names)} gifs -> {args.outdir}")
    import concurrent.futures as cf
    t0 = time.time()
    with cf.ThreadPoolExecutor(max_workers=args.workers) as ex:
        futs = [ex.submit(fetch_one, n, args.outdir) for n in names]
        for i, f in enumerate(cf.as_completed(futs), 1):
            f.result()
            if i % 25 == 0:
                el = time.time() - t0
                print(f"  {i}/{len(names)} ok={_done[0]} failed={_done[1]-_done[0]} "
                      f"{el:.0f}s", flush=True)
    el = time.time() - t0
    print(f"DONE ok={_done[0]} failed={_done[1]-_done[0]} in {el:.0f}s")
    sys.exit(0 if _done[0] == len(names) else 1)


if __name__ == "__main__":
    main()
