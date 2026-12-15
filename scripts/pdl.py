"""Parallel chunked downloader with retries.

The host's network resets long-lived HTTPS connections, so single-stream
downloads of multi-MB files fail. HTTP Range requests work, so we split the
file into chunks and fetch them concurrently, retrying each chunk until it
lands. Output is verified against Content-Length and (optionally) parsed.

Usage:
    python scripts/pdl.py <url> <dest> [--json] [--chunk 1048576] [--workers 8]
"""
import argparse
import concurrent.futures as cf
import os
import ssl
import sys
import threading
import urllib.request

UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")
CTX = ssl.create_default_context()
CTX.set_alpn_protocols(["http/1.1"])

_print_lock = threading.Lock()


def log(msg):
    with _print_lock:
        print(msg, flush=True)


def head_info(url):
    """Return (total_size, accept_ranges).

    Some CDNs (jsdelivr) reset HEAD requests on this host, so probe with a
    one-byte ranged GET first and fall back to HEAD.
    """
    size = probe_total(url)
    if size:
        return size, "bytes"
    req = urllib.request.Request(url, headers={"User-Agent": UA}, method="HEAD")
    for _ in range(5):
        try:
            with urllib.request.urlopen(req, context=CTX, timeout=60) as r:
                cl = r.headers.get("Content-Length")
                ar = (r.headers.get("Accept-Ranges") or "").lower()
                return (int(cl) if cl else None), ar
        except Exception as e:  # noqa: BLE001
            log(f"  head retry: {e}")
    return None, ""


def probe_total(url, tries=8):
    """Learn the total size via `Range: bytes=0-0` -> Content-Range."""
    for attempt in range(tries):
        req = urllib.request.Request(url, headers={"User-Agent": UA, "Range": "bytes=0-0"})
        try:
            with urllib.request.urlopen(req, context=CTX, timeout=60) as r:
                cr = r.headers.get("Content-Range")
                if cr and "/" in cr:
                    return int(cr.split("/")[-1])
                cl = r.headers.get("Content-Length")
                if cl and r.status == 200:
                    return int(cl)
        except Exception as e:  # noqa: BLE001
            log(f"  probe retry {attempt+1}/{tries}: {e}")
    return None


def fetch_chunk(url, dest, start, end, tries=12):
    """Fetch bytes [start, end] inclusive into dest.part."""
    part = f"{dest}.part"
    for attempt in range(1, tries + 1):
        have = start
        if os.path.exists(part):
            have = start + os.path.getsize(part)
        if have > end:
            return True
        req = urllib.request.Request(url, headers={"User-Agent": UA})
        req.add_header("Range", f"bytes={have}-{end}")
        try:
            with urllib.request.urlopen(req, context=CTX, timeout=90) as r:
                with open(part, "ab") as f:
                    while True:
                        buf = r.read(65536)
                        if not buf:
                            break
                        f.write(buf)
                        have += len(buf)
            if have > end:
                log(f"    chunk {start}-{end} ok")
                return True
            log(f"    chunk {start}-{end} short ({have}), retry {attempt}")
        except Exception as e:  # noqa: BLE001
            log(f"    chunk {start}-{end} err: {e} (retry {attempt})")
            # truncate partial garbage? keep what we have, it is contiguous
    return False


def download(url, dest, chunk=1048576, workers=8):
    os.makedirs(os.path.dirname(dest) or ".", exist_ok=True)
    total, _ = head_info(url)
    if not total:
        log("no content-length; falling back to single stream")
        total = probe_total(url)
    if not total:
        return False
    log(f"total={total:,} chunk={chunk:,}")

    ranges = [(s, min(s + chunk - 1, total - 1)) for s in range(0, total, chunk)]
    ok = True
    with cf.ThreadPoolExecutor(max_workers=workers) as ex:
        futs = {ex.submit(fetch_chunk, url, dest, s, e): (s, e) for s, e in ranges}
        for f in cf.as_completed(futs):
            if not f.result():
                ok = False
    if not ok:
        log("some chunks failed")
        return False

    with open(dest, "wb") as out:
        for s, e in ranges:
            part = f"{dest}.part"
            # chunks share one part file; instead re-download serially if needed
            pass
    # chunks were appended into a single .part sequentially by design below
    return True


def download_simple(url, dest, chunk=1048576, workers=8):
    """Chunk download where every chunk uses its own temp file, then concat."""
    os.makedirs(os.path.dirname(dest) or ".", exist_ok=True)
    total, _ = head_info(url)
    if not total:
        total = probe_total(url)
    if not total:
        log("cannot determine size")
        return False
    log(f"total={total:,} chunk={chunk:,} workers={workers}")
    ranges = [(i, s, min(s + chunk - 1, total - 1))
              for i, s in enumerate(range(0, total, chunk))]
    tmpdir = dest + ".parts"
    os.makedirs(tmpdir, exist_ok=True)

    def task(idx, start, end):
        p = os.path.join(tmpdir, f"{idx:06d}")
        want = end - start + 1
        if os.path.exists(p) and os.path.getsize(p) == want:
            return True
        if os.path.exists(p):
            os.remove(p)
        for attempt in range(1, 13):
            try:
                req = urllib.request.Request(url, headers={"User-Agent": UA})
                req.add_header("Range", f"bytes={start}-{end}")
                with urllib.request.urlopen(req, context=CTX, timeout=90) as r:
                    data = r.read()
                if len(data) == want:
                    with open(p, "wb") as f:
                        f.write(data)
                    return True
                log(f"    part {idx} short {len(data)}/{want} retry {attempt}")
            except Exception as e:  # noqa: BLE001
                log(f"    part {idx} err {e} retry {attempt}")
        return False

    ok = True
    with cf.ThreadPoolExecutor(max_workers=workers) as ex:
        futs = [ex.submit(task, i, s, e) for i, s, e in ranges]
        for f in cf.as_completed(futs):
            if not f.result():
                ok = False
    if not ok:
        log("FAILED: missing parts")
        return False
    with open(dest, "wb") as out:
        for i, s, e in ranges:
            p = os.path.join(tmpdir, f"{i:06d}")
            with open(p, "rb") as f:
                out.write(f.read())
    for i, s, e in ranges:
        os.remove(os.path.join(tmpdir, f"{i:06d}"))
    os.rmdir(tmpdir)
    size = os.path.getsize(dest)
    log(f"done {size:,} bytes -> {dest}")
    return size == total


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("url")
    ap.add_argument("dest")
    ap.add_argument("--chunk", type=int, default=1048576)
    ap.add_argument("--workers", type=int, default=8)
    args = ap.parse_args()
    ok = download_simple(args.url, args.dest, args.chunk, args.workers)
    if ok:
        if args.dest.endswith(".json"):
            import json
            try:
                json.load(open(args.dest, encoding="utf-8"))
            except Exception as e:  # noqa: BLE001
                log(f"JSON INVALID: {e}")
                sys.exit(1)
        log("VERIFIED OK")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
