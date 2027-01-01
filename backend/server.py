#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""暖屋日记 · 家具修复台后台（零依赖 Python 3）

功能：
  - 托管前端家具修复台页面（frontend/）
  - 公开读取家具基础数据与修复结果（游戏房间通过 /api/repairs 同步）
  - 管理员密码登录，只有持有 token 的管理员才能保存 / 还原 / 导入修复
  - 修复结果持久化在 data/repairs.json

运行：
  python3 backend/server.py
  # 或指定端口 / 密码：
  ADMIN_PASSWORD=你的强密码 PORT=8080 python3 backend/server.py

环境变量：
  HOST            监听地址，默认 0.0.0.0
  PORT            监听端口，默认 8080
  ADMIN_PASSWORD  管理员密码，默认 246813（正式部署请务必修改）
  TOKEN_TTL       登录有效秒数，默认 7 天
  DATA_DIR        数据目录，默认 backend/data
  FRONTEND_DIR    前端目录，默认 ../frontend
  TOKEN_SECRET    签名密钥，不设置会自动生成并保存到 data/secret.key
"""
import os
import re
import sys
import json
import time
import hmac
import math
import hashlib
import secrets
import threading
import mimetypes
from pathlib import Path
from urllib.parse import urlsplit, unquote
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = Path(os.environ.get("DATA_DIR", str(BASE_DIR / "data"))).resolve()
FRONTEND_DIR = Path(os.environ.get("FRONTEND_DIR", str(BASE_DIR.parent / "frontend"))).resolve()
HOST = os.environ.get("HOST", "0.0.0.0")
PORT = int(os.environ.get("PORT", "8080"))
ADMIN_PASSWORD = os.environ.get("ADMIN_PASSWORD", "246813")
TOKEN_TTL = int(os.environ.get("TOKEN_TTL", str(7 * 86400)))
MAX_BODY = 2 * 1024 * 1024
MAX_BOXES = 600
BASE_FILE = DATA_DIR / "furniture-base.json"
REPAIRS_FILE = DATA_DIR / "repairs.json"
SECRET_FILE = DATA_DIR / "secret.key"
LOCK = threading.Lock()

DATA_DIR.mkdir(parents=True, exist_ok=True)


def load_json(path, default):
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return default


BASE_DATA = load_json(BASE_FILE, {})
BASE_TYPES = BASE_DATA.get("types", {}) if isinstance(BASE_DATA, dict) else {}
ORDER = BASE_DATA.get("order", list(BASE_TYPES.keys())) if isinstance(BASE_DATA, dict) else []
CATS = BASE_DATA.get("cats", []) if isinstance(BASE_DATA, dict) else []

COLOR_RE = re.compile(r"^#[0-9a-f]{6}$")


def normalize_boxes(boxes):
    out = []
    if not isinstance(boxes, list):
        return out
    for b in boxes:
        if not isinstance(b, (list, tuple)) or len(b) < 7:
            continue
        try:
            vals = [float(x) for x in b[:6]]
        except Exception:
            continue
        if not all(math.isfinite(v) for v in vals):
            continue
        x0, x1 = sorted([vals[0], vals[1]])
        y0, y1 = sorted([vals[2], vals[3]])
        z0, z1 = sorted([vals[4], vals[5]])
        x0 = max(-10.0, min(10.0, x0))
        x1 = max(-10.0, min(10.0, x1))
        y0 = max(0.0, min(10.0, y0))
        y1 = max(0.0, min(10.0, y1))
        z0 = max(-10.0, min(10.0, z0))
        z1 = max(-10.0, min(10.0, z1))
        color = str(b[6] or "").lower()
        if not COLOR_RE.match(color):
            color = "#cccccc"
        r = lambda v: round(v, 3)
        out.append([r(x0), r(x1), r(y0), r(y1), r(z0), r(z1), color])
        if len(out) >= MAX_BOXES:
            break
    return out


def sanitize_repairs(raw):
    clean = {}
    if not isinstance(raw, dict):
        return clean
    for t, item in raw.items():
        if t not in BASE_TYPES:
            continue
        boxes = item.get("boxes") if isinstance(item, dict) else item
        nb = normalize_boxes(boxes)
        if nb:
            clean[t] = {"boxes": nb, "savedAt": int(time.time() * 1000)}
    return clean


REPAIRS = sanitize_repairs(load_json(REPAIRS_FILE, {}))


def save_repairs(rep):
    tmp = REPAIRS_FILE.with_suffix(".json.tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(rep, f, ensure_ascii=False, indent=1)
    os.replace(tmp, REPAIRS_FILE)


def get_secret():
    env = os.environ.get("TOKEN_SECRET")
    if env:
        return env.encode("utf-8")
    if SECRET_FILE.exists():
        try:
            s = SECRET_FILE.read_text(encoding="utf-8").strip()
            if s:
                return s.encode("utf-8")
        except Exception:
            pass
    s = secrets.token_hex(32)
    try:
        SECRET_FILE.write_text(s, encoding="utf-8")
    except Exception:
        pass
    return s.encode("utf-8")


SECRET = get_secret()


def make_token():
    exp = int(time.time()) + TOKEN_TTL
    msg = ("owner.%d" % exp).encode("utf-8")
    sig = hmac.new(SECRET, msg, hashlib.sha256).hexdigest()
    return "%d.%s" % (exp, sig), exp


def verify_token(token):
    if not token or "." not in token:
        return None
    exp_s, sig = token.split(".", 1)
    try:
        exp = int(exp_s)
    except Exception:
        return None
    if exp < time.time():
        return None
    want = hmac.new(SECRET, ("owner.%d" % exp).encode("utf-8"), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(want, sig):
        return None
    return exp


class Handler(BaseHTTPRequestHandler):
    server_version = "FurniStudio/1.0"

    def log_message(self, fmt, *args):
        sys.stderr.write("[%s] %s\n" % (time.strftime("%Y-%m-%d %H:%M:%S"), fmt % args))

    # ---------------- helpers ----------------
    def cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")

    def send_json(self, status, obj):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.cors()
        self.end_headers()
        try:
            self.wfile.write(body)
        except BrokenPipeError:
            pass

    def read_json(self):
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except Exception:
            length = 0
        if length <= 0:
            return {}
        if length > MAX_BODY:
            raise ValueError("请求内容太大")
        raw = self.rfile.read(length)
        try:
            data = json.loads(raw.decode("utf-8"))
        except Exception:
            raise ValueError("JSON 格式不正确")
        if not isinstance(data, dict):
            raise ValueError("JSON 格式不正确")
        return data

    def auth_exp(self):
        h = self.headers.get("Authorization", "")
        token = h[7:].strip() if h.startswith("Bearer ") else ""
        return verify_token(token)

    def require_auth(self):
        exp = self.auth_exp()
        if not exp:
            self.send_json(401, {"error": "需要管理员登录，或登录已过期"})
            return None
        return exp

    # ---------------- HTTP methods ----------------
    def do_OPTIONS(self):
        self.send_response(204)
        self.cors()
        self.send_header("Access-Control-Max-Age", "86400")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        path = urlsplit(self.path).path
        if path == "/api/health":
            return self.send_json(200, {"ok": True, "time": int(time.time())})
        if path == "/api/furniture":
            with LOCK:
                reps = json.loads(json.dumps(REPAIRS))
            return self.send_json(200, {"order": ORDER, "cats": CATS, "base": BASE_TYPES, "repairs": reps})
        if path == "/api/repairs":
            with LOCK:
                reps = json.loads(json.dumps(REPAIRS))
            return self.send_json(200, {"repairs": reps})
        if path == "/api/me":
            exp = self.auth_exp()
            if not exp:
                return self.send_json(401, {"error": "未登录或登录已过期"})
            return self.send_json(200, {"owner": True, "expiresAt": exp})
        if path.startswith("/api/"):
            return self.send_json(404, {"error": "接口不存在"})
        return self.serve_static(path)

    def do_POST(self):
        path = urlsplit(self.path).path
        try:
            if path == "/api/login":
                data = self.read_json()
                pw = str(data.get("password") or "")
                if not hmac.compare_digest(pw.encode("utf-8"), ADMIN_PASSWORD.encode("utf-8")):
                    time.sleep(0.4)
                    return self.send_json(401, {"error": "密码不正确"})
                token, exp = make_token()
                return self.send_json(200, {"token": token, "expiresAt": exp})
            if path == "/api/repairs":
                if not self.require_auth():
                    return
                data = self.read_json()
                clean = sanitize_repairs(data.get("repairs"))
                global REPAIRS
                with LOCK:
                    REPAIRS = clean
                    save_repairs(REPAIRS)
                return self.send_json(200, {"ok": True, "repairs": REPAIRS})
            return self.send_json(404, {"error": "接口不存在"})
        except ValueError as e:
            return self.send_json(400, {"error": str(e)})
        except Exception as e:
            sys.stderr.write("server error: %r\n" % (e,))
            return self.send_json(500, {"error": "服务器内部错误"})

    def do_PUT(self):
        path = urlsplit(self.path).path
        try:
            if path == "/api/repairs":
                if not self.require_auth():
                    return
                data = self.read_json()
                clean = sanitize_repairs(data.get("repairs"))
                global REPAIRS
                with LOCK:
                    REPAIRS = clean
                    save_repairs(REPAIRS)
                return self.send_json(200, {"ok": True, "repairs": REPAIRS})
            m = re.match(r"^/api/repairs/([a-zA-Z0-9_-]+)$", path)
            if m:
                if not self.require_auth():
                    return
                t = m.group(1)
                if t not in BASE_TYPES:
                    return self.send_json(404, {"error": "没有这件家具"})
                data = self.read_json()
                boxes = normalize_boxes(data.get("boxes"))
                if not boxes:
                    return self.send_json(400, {"error": "至少需要 1 个有效部件"})
                with LOCK:
                    REPAIRS[t] = {"boxes": boxes, "savedAt": int(time.time() * 1000)}
                    save_repairs(REPAIRS)
                    reps = json.loads(json.dumps(REPAIRS))
                return self.send_json(200, {"ok": True, "type": t, "repair": reps[t], "repairs": reps})
            return self.send_json(404, {"error": "接口不存在"})
        except ValueError as e:
            return self.send_json(400, {"error": str(e)})
        except Exception as e:
            sys.stderr.write("server error: %r\n" % (e,))
            return self.send_json(500, {"error": "服务器内部错误"})

    def do_DELETE(self):
        path = urlsplit(self.path).path
        try:
            m = re.match(r"^/api/repairs/([a-zA-Z0-9_-]+)$", path)
            if not m:
                return self.send_json(404, {"error": "接口不存在"})
            if not self.require_auth():
                return
            t = m.group(1)
            with LOCK:
                if t in REPAIRS:
                    del REPAIRS[t]
                    save_repairs(REPAIRS)
                reps = json.loads(json.dumps(REPAIRS))
            return self.send_json(200, {"ok": True, "repairs": reps})
        except Exception as e:
            sys.stderr.write("server error: %r\n" % (e,))
            return self.send_json(500, {"error": "服务器内部错误"})

    # ---------------- static files ----------------
    def serve_static(self, path):
        if path in ("", "/"):
            rel = "index.html"
        else:
            rel = unquote(path.lstrip("/"))
        try:
            full = (FRONTEND_DIR / rel).resolve()
            full.relative_to(FRONTEND_DIR)
        except Exception:
            return self.send_json(403, {"error": "forbidden"})
        if full.is_dir():
            full = full / "index.html"
        if not full.is_file():
            self.send_response(404)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.end_headers()
            try:
                self.wfile.write("404 Not Found".encode("utf-8"))
            except BrokenPipeError:
                pass
            return
        data = full.read_bytes()
        ctype = mimetypes.guess_type(str(full))[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript", "application/json", "image/svg+xml"):
            ctype += "; charset=utf-8"
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache" if full.suffix == ".html" else "public, max-age=300")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.cors()
        self.end_headers()
        try:
            self.wfile.write(data)
        except BrokenPipeError:
            pass


def main():
    if not BASE_TYPES:
        print("找不到家具基础数据: %s" % BASE_FILE, file=sys.stderr)
        sys.exit(1)
    ThreadingHTTPServer.allow_reuse_address = True
    httpd = ThreadingHTTPServer((HOST, PORT), Handler)
    print("暖屋家具修复台已启动: http://%s:%d  (前端: %s)" % ("127.0.0.1" if HOST == "0.0.0.0" else HOST, PORT, FRONTEND_DIR))
    if ADMIN_PASSWORD == "246813":
        print("提醒：正在使用默认管理员密码 246813，正式部署请通过环境变量 ADMIN_PASSWORD 修改。")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止")
        httpd.server_close()


if __name__ == "__main__":
    main()
