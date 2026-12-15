"""Resumable, multi-mirror downloader (Windows-friendly).

raw.githubusercontent.com is unreachable from this host (TLS failure), and even
working hosts truncate large responses. This helper:
  * tries a list of mirrors in order
  * uses HTTP Range to resume partial downloads until Content-Length is reached
  * verifies the result parses (for JSON) before accepting it

Usage:
    python scripts/download.py <url> <dest> [--json]
    python scripts/download.py --from-mirrors "<base1>|<base2>" "<path>" <dest>
"""
import argparse
import os
import ssl
import sys
import urllib.request

UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")
CTX = ssl.create_default_context()
CTX.set_alpn_protocols(["http/1.1"])


def _open(url, start=0):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "*/*"})
    if start:
        req.add_header("Range", f"bytes={start}-")
    return urllib.request.urlopen(req, context=CTX, timeout=90)


def download(url, dest, expect_json=False, max_rounds=40):
    """Download url to dest, resuming across truncated responses."""
    os.makedirs(os.path.dirname(dest) or ".", exist_ok=True)
    if os.path.exists(dest):
        os.remove(dest)
    total = None
    for rnd in range(max_rounds):
        have = os.path.getsize(dest) if os.path.exists(dest) else 0
        try:
            resp = _open(url, have)
        except Exception as e:  # noqa: BLE001
            print(f"  [rnd {rnd}] open failed: {e}")
            continue
        with resp:
            if total is None:
                cl = resp.headers.get("Content-Length")
                rng = resp.headers.get("Content-Range")
                if rng and "/" in rng:
                    total = int(rng.split("/")[-1])
                elif cl:
                    total = int(cl) + have
            mode = "ab" if have else "wb"
            try:
                with open(dest, mode) as f:
                    while True:
                        chunk = resp.read(65536)
                        if not chunk:
                            break
                        f.write(chunk)
            except Exception as e:  # noqa: BLE001
                print(f"  [rnd {rnd}] read interrupted: {e}")
        have = os.path.getsize(dest) if os.path.exists(dest) else 0
        print(f"  [rnd {rnd}] have {have:,}" + (f"/{total:,}" if total else "") +
              (" DONE" if total and have >= total else ""))
        if total and have >= total:
            break
        if not total and have == 0:
            continue
    if expect_json:
        import json
        try:
            json.load(open(dest, encoding="utf-8"))
        except Exception as e:  # noqa: BLE001
            print(f"FAIL json invalid: {e}")
            return False
    if total and os.path.getsize(dest) < total:
        print(f"FAIL incomplete {os.path.getsize(dest)}/{total}")
        return False
    print(f"OK {os.path.getsize(dest):,} -> {dest}")
    return True


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("url")
    ap.add_argument("dest")
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--mirrors", default="",
                    help="pipe separated mirror url templates; {path} placeholder")
    args = ap.parse_args()
    urls = [args.url]
    if args.mirrors:
        urls = [m.replace("{path}", args.url.split("/", 3)[-1]) for m in args.mirrors.split("|")]
    for u in urls:
        print(f"-> {u}")
        if download(u, args.dest, expect_json=args.json):
            return 0
    return 1


if __name__ == "__main__":
    sys.exit(main())
