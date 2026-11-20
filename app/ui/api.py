"""화면이 API를 부르는 곳. 화면은 DB를 직접 보지 않는다."""

import httpx

from app import config


class ApiError(Exception):
    def __init__(self, message: str, code: str = "", details: list | None = None, status: int = 0):
        super().__init__(message)
        self.message, self.code, self.details, self.status = message, code, details or [], status


_client = None


def client():
    global _client
    if _client is None:
        _client = httpx.Client(base_url=config.API_URL.removesuffix("/api"), timeout=120)
    return _client


def use_client(replacement) -> None:
    """테스트에서 API 클라이언트를 바꿔 끼운다."""
    global _client
    _client = replacement


def call(method: str, path: str, raw: bool = False, **kwargs):
    try:
        response = client().request(method, f"/api{path}", **kwargs)
    except httpx.HTTPError as e:
        raise ApiError(f"API 서버에 연결할 수 없습니다 ({config.API_URL}). 서버가 켜져 있는지 확인하세요. [{type(e).__name__}]") from None
    if response.status_code >= 400:
        try:
            error = response.json()["error"]
            raise ApiError(error["message"], error.get("code", ""), error.get("details"), response.status_code)
        except (ValueError, KeyError, TypeError):
            raise ApiError(f"요청이 실패했습니다 (HTTP {response.status_code})", status=response.status_code) from None
    return response if raw else response.json()


def get(path, **kw):
    return call("GET", path, **kw)


def post(path, **kw):
    return call("POST", path, **kw)


def put(path, **kw):
    return call("PUT", path, **kw)


def delete(path, **kw):
    return call("DELETE", path, **kw)
