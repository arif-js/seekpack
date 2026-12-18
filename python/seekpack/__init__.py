"""Python client for seekpack, a local search engine for AI agents."""

from __future__ import annotations

import json
import os
import shutil
import socket
import subprocess
import time
import urllib.error
import urllib.request
from typing import Any, Optional

__all__ = ["Seekpack", "SeekpackError"]
__version__ = "0.3.0"


class SeekpackError(RuntimeError):
    pass


class Seekpack:
    def __init__(self, base_url: str = "http://127.0.0.1:8790", token: Optional[str] = None, timeout: float = 120.0):
        self.base_url = base_url.rstrip("/")
        self.token = token or os.environ.get("SEEKPACK_TOKEN")
        self.timeout = timeout
        self._proc: Optional[subprocess.Popen] = None

    @classmethod
    def spawn(cls, port: Optional[int] = None, command: Optional[list] = None, wait: float = 60.0) -> "Seekpack":
        if port is None:
            with socket.socket() as s:
                s.bind(("127.0.0.1", 0))
                port = s.getsockname()[1]
        if command is None:
            if shutil.which("seekpack"):
                command = ["seekpack"]
            elif shutil.which("npx"):
                command = ["npx", "-y", "seekpack"]
            else:
                raise SeekpackError("Neither seekpack nor npx was found. Install Node 22.19+ and run: npm i -g seekpack")
        client = cls(f"http://127.0.0.1:{port}")
        client._proc = subprocess.Popen(command + ["serve", "--port", str(port)], stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        deadline = time.time() + wait
        while time.time() < deadline:
            if client._proc.poll() is not None:
                err = client._proc.stderr.read().decode() if client._proc.stderr else ""
                raise SeekpackError(f"seekpack serve exited: {err.strip()}")
            try:
                with urllib.request.urlopen(f"{client.base_url}/health", timeout=2) as r:
                    if r.status == 200:
                        return client
            except (urllib.error.URLError, ConnectionError, OSError):
                time.sleep(0.3)
        client.close()
        raise SeekpackError("seekpack serve did not start in time")

    def close(self) -> None:
        if self._proc and self._proc.poll() is None:
            self._proc.terminate()
            try:
                self._proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                self._proc.kill()
        self._proc = None

    def __enter__(self) -> "Seekpack":
        return self

    def __exit__(self, *exc: Any) -> None:
        self.close()

    def _call(self, op: str, params: dict, markdown: bool = False) -> Any:
        body = {k: v for k, v in params.items() if v is not None}
        if markdown:
            body["format"] = "markdown"
        req = urllib.request.Request(
            f"{self.base_url}/api/{op}",
            data=json.dumps(body).encode(),
            method="POST",
            headers={"content-type": "application/json", **({"authorization": f"Bearer {self.token}"} if self.token else {})},
        )
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as r:
                raw = r.read().decode("utf-8")
        except urllib.error.HTTPError as e:
            detail = e.read().decode("utf-8", "replace")
            try:
                detail = json.loads(detail).get("error", detail)
            except ValueError:
                pass
            raise SeekpackError(f"{op} failed ({e.code}): {detail}") from None
        return raw if markdown else json.loads(raw)

    def search(self, query, budget_tokens: Optional[int] = None, mode: Optional[str] = None, sources: Optional[list] = None, **kw: Any) -> dict:
        return self._call("search", {"query": query, "budget_tokens": budget_tokens, "mode": mode, "sources": sources, **kw})

    def search_markdown(self, query, **kw: Any) -> str:
        return self._call("search", {"query": query, **kw}, markdown=True)

    def fetch(self, url: str, focus: Optional[str] = None, **kw: Any) -> dict:
        return self._call("fetch", {"url": url, "focus": focus, **kw})

    def expand(self, id: str, budget_tokens: Optional[int] = None) -> dict:
        return self._call("expand", {"id": id, "budget_tokens": budget_tokens})

    def research(self, question: str, depth: Optional[str] = None, sub_questions: Optional[list] = None, **kw: Any) -> dict:
        return self._call("research", {"question": question, "depth": depth, "sub_questions": sub_questions, **kw})

    def crawl(self, url: str, query: Optional[str] = None, max_pages: Optional[int] = None, **kw: Any) -> dict:
        return self._call("crawl", {"url": url, "query": query, "max_pages": max_pages, **kw})

    def verify(self, claim: str, budget_tokens: Optional[int] = None, **kw: Any) -> dict:
        return self._call("verify", {"claim": claim, "budget_tokens": budget_tokens, **kw})

    def extract(self, fields: list, url=None, query: Optional[str] = None, **kw: Any) -> dict:
        return self._call("extract", {"fields": fields, "url": url, "query": query, **kw})

    def watch(self, url: Optional[str] = None, action: Optional[str] = None, focus: Optional[str] = None, **kw: Any) -> dict:
        return self._call("watch", {"url": url, "action": action, "focus": focus, **kw})

    def index(self) -> dict:
        return self._call("index", {})

    def status(self) -> dict:
        return self._call("status", {})
