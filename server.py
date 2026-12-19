# -*- coding: utf-8 -*-
"""Stronger 本地服务器（纯标准库，仅绑定 127.0.0.1）

静态文件 + 一个极简的本地持久化接口：

  GET  /api/state   读取 assets/data/state.json（不存在返回 {}）
  POST /api/state   校验后原子写入 assets/data/state.json
  GET/POST /api/plan 旧版兼容接口（只映射到 state.plan）

安全约束（本项目只在本机使用，但必要的边界仍然收紧）：
  * 只监听 127.0.0.1，不对外网开放；
  * 只提供白名单扩展名的静态文件，禁止目录浏览、禁止 .py/.cmd/.md 等源码外泄；
  * 所有路径都做 realpath 校验，拒绝目录穿越；
  * 状态文件只允许固定路径 + 固定字段，原子替换写入；
  * 响应带 nosniff / CSP / 禁止被 iframe 嵌套等安全头。

数据只落在项目目录的文件里，不联网、不引入任何数据库或存储中间件。
"""
import json
import re
import os
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote, urlparse

ROOT = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(ROOT, "assets", "data")
STATE = os.path.join(DATA_DIR, "state.json")
PORT = 8765

MAX_BODY = 4 * 1024 * 1024          # 状态文件上限 4MB
MAX_STATE_DAYS = 3660               # 最多 10 年的每日记录
MAX_ITEMS_PER_DAY = 120             # 单日最多 120 个动作

# 只允许浏览器真正需要的静态资源类型
ALLOWED_EXT = {
    ".html", ".css", ".js", ".mjs", ".json", ".svg", ".png", ".jpg", ".jpeg",
    ".gif", ".webp", ".bin", ".ico", ".woff", ".woff2", ".ttf", ".map",
    ".webmanifest", ".txt",
}

MIME = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".bin": "application/octet-stream",
    ".ico": "image/x-icon",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".ttf": "font/ttf",
    ".map": "application/json; charset=utf-8",
    ".webmanifest": "application/manifest+json",
    ".txt": "text/plain; charset=utf-8",
}

SECURITY_HEADERS = [
    ("X-Content-Type-Options", "nosniff"),
    ("Referrer-Policy", "no-referrer"),
    ("X-Frame-Options", "DENY"),
    ("Permissions-Policy", "geolocation=(), microphone=(), camera=(), payment=()"),
    ("Content-Security-Policy",
     "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; "
     "script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; "
     "form-action 'none'; frame-ancestors 'none'"),
]

WRITE_LOCK = threading.Lock()


def _clean_state(obj):
    """只保留约定的字段，避免任意 JSON 撑大状态文件。"""
    if not isinstance(obj, dict):
        raise ValueError("expected object")
    out = {"v": 4, "updated": int(obj.get("updated") or 0)}

    def clean_plan(src):
        days = src.get("days") if isinstance(src.get("days"), dict) else {}
        rest = src.get("rest") if isinstance(src.get("rest"), dict) else {}
        clean_days, clean_rest = {}, {}
        for day, items in days.items():
            if not isinstance(day, str) or len(day) > 12:
                continue
            if not isinstance(items, list):
                continue
            clean_days[day] = [x for x in items[:MAX_ITEMS_PER_DAY]
                               if isinstance(x, dict) and x.get("id")]
            clean_rest[day] = bool(rest.get(day))
        pool = src.get("pool") if isinstance(src.get("pool"), list) else []
        return {
            "pool": [x for x in pool[:MAX_ITEMS_PER_DAY]
                     if isinstance(x, dict) and x.get("id")],
            "days": clean_days,
            "rest": clean_rest,
        }

    plan = obj.get("plan")
    if isinstance(plan, dict):
        out["plan"] = clean_plan(plan)

    # 按周保存的计划：{ 'YYYY-MM-DD': plan }，最多 60 周
    plans = obj.get("plans")
    if isinstance(plans, dict):
        clean_plans = {}
        for key, p in list(plans.items())[:60]:
            if not isinstance(key, str) or not re.match(r'^\d{4}-\d{2}-\d{2}$', key):
                continue
            if not isinstance(p, dict):
                continue
            clean_plans[key] = clean_plan(p)
        out["plans"] = clean_plans

    logs = obj.get("logs")
    if isinstance(logs, dict):
        clean_logs = {}
        for iso, rec in list(logs.items())[:MAX_STATE_DAYS]:
            if not isinstance(iso, str) or len(iso) != 10 or not isinstance(rec, dict):
                continue
            # 允许「只有有氧、没有力量动作」的记录
            items = rec.get("items")
            if not isinstance(items, list):
                items = []
            keep = []
            for r in items[:MAX_ITEMS_PER_DAY]:
                if not isinstance(r, dict) or not r.get("id"):
                    continue
                try:
                    sets = int(r.get("sets") or 0)
                    reps = int(r.get("reps") or 0)
                    weight = float(r.get("weight") or 0)
                    minutes = int(r.get("minutes") or 0)
                except (TypeError, ValueError):
                    continue
                rid = str(r["id"])[:80]
                rname = str(r.get("name") or r["id"])[:160]
                target = str(r.get("target") or "")[:40]
                if sets > 0:
                    keep.append({
                        "id": rid,
                        "name": rname,
                        "sets": max(0, min(20, sets)),
                        "reps": max(0, min(50, reps)),
                        "weight": max(0.0, min(999.0, round(weight, 1))),
                        "target": target,
                    })
                elif minutes > 0:
                    # 有氧动作：只记整数分钟（1~200）
                    keep.append({
                        "id": rid,
                        "name": rname,
                        "minutes": max(1, min(200, minutes)),
                        "target": target,
                    })
            # 有氧：类型 + 整数分钟（1~200）
            cardio = []
            raw_cardio = rec.get("cardio")
            if isinstance(raw_cardio, list):
                for c in raw_cardio[:20]:
                    if not isinstance(c, dict):
                        continue
                    ctype = str(c.get("type") or "")[:12]
                    try:
                        minutes = int(c.get("minutes") or 0)
                    except (TypeError, ValueError):
                        continue
                    if not ctype or minutes <= 0:
                        continue
                    cardio.append({"type": ctype, "minutes": max(1, min(200, minutes))})

            if keep or cardio:
                one = {"day": str(rec.get("day") or "")[:12], "items": keep}
                if cardio:
                    one["cardio"] = cardio
                clean_logs[iso] = one
        out["logs"] = clean_logs

    return out


class Handler(BaseHTTPRequestHandler):
    server_version = "StrongerLocal/3"
    protocol_version = "HTTP/1.1"

    # ---------------- 基础响应 ----------------
    def _headers(self, code, ctype, length, extra=None):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(length))
        self.send_header("Cache-Control", "no-store")
        for k, v in SECURITY_HEADERS:
            self.send_header(k, v)
        for k, v in (extra or []):
            self.send_header(k, v)
        self.end_headers()

    def _json(self, code, obj):
        data = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self._headers(code, "application/json; charset=utf-8", len(data))
        self._body(data)

    def _body(self, data):
        if self.command == "HEAD":
            return
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _error(self, code, msg):
        self._json(code, {"error": msg})

    # ---------------- 路由 ----------------
    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        path = urlparse(self.path).path
        if path == "/api/state":
            return self._read_state()
        if path == "/api/plan":
            return self._read_plan_compat()
        return self._serve_static(path)

    def do_POST(self):
        path = urlparse(self.path).path
        if path == "/api/state":
            return self._write_state(wrap=False)
        if path == "/api/plan":
            return self._write_state(wrap=True)
        return self._error(404, "not found")

    # ---------------- 状态读写 ----------------
    def _read_state(self):
        try:
            with open(STATE, "rb") as fh:
                data = fh.read()
        except FileNotFoundError:
            data = b"{}"
        except OSError as exc:
            return self._error(500, str(exc))
        if not data:
            data = b"{}"
        self._headers(200, "application/json; charset=utf-8", len(data))
        self._body(data)

    def _read_plan_compat(self):
        try:
            with open(STATE, "rb") as fh:
                obj = json.loads(fh.read().decode("utf-8") or "{}")
        except (OSError, ValueError):
            obj = {}
        plan = obj.get("plan") if isinstance(obj, dict) else None
        self._json(200, plan or {})

    def _read_body(self):
        try:
            n = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            n = 0
        if n <= 0:
            return None
        if n > MAX_BODY:
            return "too-large"
        return self.rfile.read(n)

    def _write_state(self, wrap):
        raw = self._read_body()
        if raw == "too-large":
            return self._error(413, "payload too large")
        if raw is None:
            return self._error(400, "empty body")
        try:
            obj = json.loads(raw.decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            return self._error(400, "invalid json")
        if not isinstance(obj, dict):
            return self._error(400, "expected object")
        if wrap:
            obj = {"v": 3, "updated": 0, "plan": obj}
        try:
            clean = _clean_state(obj)
        except ValueError as exc:
            return self._error(400, str(exc))

        os.makedirs(DATA_DIR, exist_ok=True)
        tmp = STATE + ".tmp"
        with WRITE_LOCK:
            try:
                with open(tmp, "w", encoding="utf-8") as fh:
                    json.dump(clean, fh, ensure_ascii=False, separators=(",", ":"))
                os.replace(tmp, STATE)      # 原子替换，避免写一半的文件
            except OSError as exc:
                try:
                    os.unlink(tmp)
                except OSError:
                    pass
                return self._error(500, str(exc))
        self._json(200, {"ok": True})

    # ---------------- 静态文件 ----------------
    def _serve_static(self, path):
        rel = unquote(path)
        if "\x00" in rel or "\\" in rel:
            return self._error(400, "bad path")
        if rel in ("", "/"):
            rel = "/index.html"

        # 目录一律不列目录
        target = os.path.realpath(os.path.join(ROOT, rel.lstrip("/")))
        if target != ROOT and not target.startswith(ROOT + os.sep):
            return self._error(403, "forbidden")
        if os.path.isdir(target):
            index = os.path.join(target, "index.html")
            if os.path.isfile(index) and target != ROOT:
                target = index
            else:
                return self._error(404, "not found")

        ext = os.path.splitext(target)[1].lower()
        if ext not in ALLOWED_EXT:
            return self._error(404, "not found")
        try:
            size = os.path.getsize(target)
            with open(target, "rb") as fh:
                data = fh.read()
        except FileNotFoundError:
            return self._error(404, "not found")
        except OSError as exc:
            return self._error(500, str(exc))
        self._headers(200, MIME.get(ext, "application/octet-stream"), size)
        self._body(data)

    def log_message(self, fmt, *args):    # 安静模式：不刷屏，也不落日志文件
        pass


def main():
    srv = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    srv.daemon_threads = True
    print(f"Stronger local server: http://127.0.0.1:{PORT}/")
    print(f"state file: {STATE}")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
