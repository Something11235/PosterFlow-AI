"""Supabase authentication and server-only database access helpers.

The browser only receives the anon key. This module is intentionally used by
Flask/Vercel Functions so platform credits and service keys never reach React.
"""

from __future__ import annotations

import base64
import logging
import os
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import date
from functools import lru_cache
from typing import Any

import jwt
import requests
from jwt import PyJWKClient
from werkzeug.exceptions import Locked


SUPABASE_URL = os.getenv("SUPABASE_URL", "").strip().rstrip("/")
SUPABASE_SERVICE_ROLE_KEY = (
    os.getenv("SUPABASE_SERVICE_ROLE_KEY", "").strip() or os.getenv("SUPABASE_SECRET_KEY", "").strip()
)
SUPABASE_JWT_SECRET = os.getenv("SUPABASE_JWT_SECRET", "").strip()
SUPABASE_JWT_AUDIENCE = os.getenv("SUPABASE_JWT_AUDIENCE", "authenticated").strip() or "authenticated"
REQUEST_TIMEOUT_SECONDS = 12


class ModelPaused(Locked):
    """A model was paused before the new request could reserve credits."""

    description = "该模型暂时无法使用，请选择其他模型。"


class SupabaseError(Exception):
    def __init__(self, code: str, message: str, status: int = 503, detail: str = ""):
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = status
        self.detail = detail


@dataclass(frozen=True)
class AuthenticatedUser:
    id: str
    email: str
    claims: dict[str, Any]


def is_supabase_configured() -> bool:
    return bool(SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY)


def _require_supabase_config() -> None:
    if not is_supabase_configured():
        raise SupabaseError(
            "SUPABASE_NOT_CONFIGURED",
            "平台账户服务尚未配置",
            503,
            "请在服务端配置 SUPABASE_URL 与 SUPABASE_SERVICE_ROLE_KEY 后再启用平台积分模式。",
        )


def _auth_issuer() -> str:
    return f"{SUPABASE_URL}/auth/v1"


@lru_cache(maxsize=1)
def _jwks_client() -> PyJWKClient:
    _require_supabase_config()
    return PyJWKClient(f"{_auth_issuer()}/.well-known/jwks.json", cache_keys=True, lifespan=300)


def _decode_access_token(token: str) -> dict[str, Any]:
    _require_supabase_config()
    if not token:
        raise SupabaseError("AUTH_REQUIRED", "请先登录后再使用平台积分", 401)
    try:
        header = jwt.get_unverified_header(token)
        algorithm = str(header.get("alg", ""))
        options = {"require": ["exp", "sub", "aud", "iss"]}
        if algorithm.startswith("HS") and SUPABASE_JWT_SECRET:
            return jwt.decode(
                token,
                SUPABASE_JWT_SECRET,
                algorithms=[algorithm],
                audience=SUPABASE_JWT_AUDIENCE,
                issuer=_auth_issuer(),
                options=options,
            )
        signing_key = _jwks_client().get_signing_key_from_jwt(token).key
        return jwt.decode(
            token,
            signing_key,
            algorithms=[algorithm],
            audience=SUPABASE_JWT_AUDIENCE,
            issuer=_auth_issuer(),
            options=options,
        )
    except SupabaseError:
        raise
    except jwt.ExpiredSignatureError as exc:
        raise SupabaseError("AUTH_SESSION_EXPIRED", "登录状态已过期，请重新登录", 401) from exc
    except jwt.PyJWKClientConnectionError as exc:
        raise SupabaseError("AUTH_VERIFY_UNAVAILABLE", "暂时无法验证登录状态", 503) from exc
    except jwt.PyJWTError as exc:
        raise SupabaseError("AUTH_TOKEN_INVALID", "登录凭证无效，请重新登录", 401) from exc
    except requests.RequestException as exc:
        raise SupabaseError("AUTH_VERIFY_UNAVAILABLE", "暂时无法验证登录状态", 503) from exc


def authenticate_access_token(token: str) -> AuthenticatedUser:
    claims = _decode_access_token(token)
    user_id = str(claims.get("sub", ""))
    try:
        uuid.UUID(user_id)
    except ValueError as exc:
        raise SupabaseError("AUTH_TOKEN_INVALID", "登录凭证无效，请重新登录", 401) from exc
    return AuthenticatedUser(id=user_id, email=str(claims.get("email", "")), claims=claims)


class SupabaseGateway:
    """Small PostgREST wrapper using the server-only service key."""

    def __init__(self, *, base_url=None, service_key=None) -> None:
        if base_url is None and service_key is None:
            _require_supabase_config()
            base_url, service_key = SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
        elif not base_url or not service_key:
            raise ValueError("A project URL and its matching service key are required.")
        self.base_url = base_url.rstrip("/")
        self._headers = {
            "apikey": service_key,
            "Content-Type": "application/json",
        }
        # New sb_secret_* keys are opaque API keys, not JWTs. Sending one as
        # Authorization: Bearer makes Supabase reject it as "Invalid JWT".
        # Legacy service_role JWT keys still need the bearer header.
        if not service_key.startswith("sb_secret_"):
            self._headers["Authorization"] = f"Bearer {service_key}"

    def _request(self, method: str, path: str, *, params=None, body=None, headers=None, timeout=REQUEST_TIMEOUT_SECONDS) -> Any:
        try:
            response = requests.request(
                method,
                f"{self.base_url}{path}",
                params=params,
                json=body,
                headers={**self._headers, **(headers or {})},
                timeout=timeout,
            )
        except requests.RequestException as exc:
            raise SupabaseError("SUPABASE_UNAVAILABLE", "账户服务暂时不可用，请稍后重试", 503) from exc
        if response.status_code >= 400:
            try:
                response_data = response.json()
            except ValueError:
                response_data = {}
            code = str(response_data.get("code") or "SUPABASE_REQUEST_FAILED")
            if response.status_code == 423 and code == "PT423" and response_data.get("message") == "MODEL_PAUSED":
                raise ModelPaused()
            raise SupabaseError(code, "账户数据处理失败，请稍后重试", 503)
        if response.status_code == 204 or not response.content:
            return None
        try:
            return response.json()
        except ValueError as exc:
            raise SupabaseError("SUPABASE_BAD_RESPONSE", "账户服务返回了无效数据", 503) from exc

    def rpc(self, name: str, payload: dict[str, Any]) -> Any:
        return self._request("POST", f"/rest/v1/rpc/{name}", body=payload)

    def record_image_settings(self, user_id, request_id, data, *, resolution=None, quality=None, output_format=None):
        """Record portable, validated controls only. Never delay billing recovery on failure."""
        settings = {}
        size = data.get('size')
        if size == 'custom':
            try:
                width, height = int(data['custom_width']), int(data['custom_height'])
                if 0 < width <= 65535 and 0 < height <= 65535:
                    settings.update(size='custom', custom_width=width, custom_height=height)
            except (KeyError, TypeError, ValueError, OverflowError):
                pass
        elif size in ('square_1_1', 'landscape_16_9', 'portrait_9_16', 'landscape_4_3', 'portrait_3_4',
                      'landscape_3_2', 'portrait_2_3', 'wide_21_9', 'landscape_5_4', 'portrait_4_5',
                      'landscape_4_1', 'portrait_1_4', 'landscape_8_1', 'portrait_1_8'):
            settings['size'] = size
        if isinstance(resolution, str) and resolution.upper() in ('1K','1.5K','2K','3K','4K'):
            settings['resolution'] = resolution.upper()
        if quality == 'auto':
            settings['quality'] = quality
        if output_format in ('png','gif','jpeg','webp'):
            settings['output_format'] = output_format
        if settings:
            try:
                self._request('POST', '/rest/v1/rpc/record_image_settings', timeout=2, body={
                    'p_owner': user_id, 'p_request': request_id, 'p_settings': settings})
            except SupabaseError as exc:
                logging.getLogger(__name__).warning('image_settings request_id=%s code=%s', request_id, exc.code)

    def confirm_signup_email(self, token_hash: str) -> str:
        # Verify the emailed proof with Auth; never use an admin user update to
        # mark an address confirmed. Discard any session returned by Auth.
        result = self._request(
            "POST", "/auth/v1/verify", body={"token_hash": token_hash, "type": "email"}
        )
        user = result.get("user") if isinstance(result, dict) else None
        if not isinstance(user, dict) or not user.get("email_confirmed_at"):
            raise SupabaseError("SUPABASE_BAD_RESPONSE", "暂时无法确认邮箱验证结果", 503)
        try:
            return str(uuid.UUID(user.get("id")))
        except (ValueError, TypeError, AttributeError):
            raise SupabaseError("SUPABASE_BAD_RESPONSE", "暂时无法确认邮箱验证结果", 503) from None

    def ensure_signup_bonus(self, user_id: str) -> dict[str, Any]:
        return self.rpc("ensure_signup_bonus", {"p_user_id": user_id})

    def verify_password_recovery(self, token_hash: str) -> str:
        result = self._request(
            "POST", "/auth/v1/verify", body={"token_hash": token_hash, "type": "recovery"}
        )
        user = result.get("user") if isinstance(result, dict) else None
        token = result.get("access_token") if isinstance(result, dict) else None
        if not isinstance(user, dict) or not user.get("id") or not isinstance(token, str) or not token:
            raise SupabaseError("SUPABASE_BAD_RESPONSE", "暂时无法确认重置链接", 503)
        # The recovery session stays in an HttpOnly cookie, never in JSON or localStorage.
        return token

    def validate_recovery_access_token(self, access_token: str) -> None:
        # Compatibility with previously sent implicit-flow email links. Auth, not
        # decoded/unverified browser claims, must validate this user's session.
        user = self._request("GET", "/auth/v1/user", headers={"Authorization": f"Bearer {access_token}"})
        if not isinstance(user, dict) or not user.get("id"):
            raise SupabaseError("bad_jwt", "重置链接已失效", 401)

    def update_recovered_password(self, access_token: str, password: str) -> None:
        # Use the recovery user's authorization, never an admin password update.
        user = self._request(
            "PUT", "/auth/v1/user", body={"password": password},
            headers={"Authorization": f"Bearer {access_token}"},
        )
        if not isinstance(user, dict) or not user.get("id"):
            raise SupabaseError("SUPABASE_BAD_RESPONSE", "暂时无法确认密码修改结果", 503)

    def reserve_credits(
        self,
        user_id: str,
        request_id: str,
        count: int,
        provider: str,
        model: str,
        prompt: str,
        user_daily_limit: int | None,
        platform_daily_limit: int | None,
    ) -> dict[str, Any]:
        return self.rpc(
            "reserve_platform_credits",
            {
                "p_user_id": user_id,
                "p_request_id": request_id,
                "p_count": count,
                "p_provider": provider,
                "p_model": model,
                "p_prompt": prompt,
                "p_user_daily_limit": user_daily_limit,
                "p_platform_daily_limit": platform_daily_limit,
            },
        )

    def settle_generation(self, job_id: str, generated_count: int, duration_ms: int, image_keys: list[str]) -> dict[str, Any]:
        return self.rpc(
            "settle_generation",
            {
                "p_job_id": job_id,
                "p_generated_count": generated_count,
                "p_duration_ms": duration_ms,
                "p_image_keys": image_keys,
            },
        )

    def refund_generation(self, job_id: str, reason: str) -> dict[str, Any]:
        return self.rpc("refund_generation", {"p_job_id": job_id, "p_reason": reason[:120]})

    def generation_by_request_id(self, user_id: str, request_id: str) -> dict[str, Any] | None:
        rows = self._request(
            "GET",
            "/rest/v1/generation_jobs",
            params={
                "user_id": f"eq.{user_id}",
                "request_id": f"eq.{request_id}",
                "select": "status,image_keys,prompt,generated_count,charged_credits,error_code",
                "limit": "1",
            },
        )
        return rows[0] if rows else None

    def recover_stale_generation_jobs(self, user_id: str, stale_after_minutes: int = 10) -> dict[str, Any]:
        """Refund platform jobs left running after a serverless timeout."""
        try:
            return self.rpc(
                "recover_stale_generation_jobs",
                {
                    "p_user_id": user_id,
                    "p_stale_after_minutes": stale_after_minutes,
                },
            )
        except SupabaseError as error:
            # Keep older deployments usable until the append-only migration is applied.
            if error.code not in {"PGRST202", "42883"}:
                raise
            return {"ok": True, "recovered": 0, "migration_pending": True}

    def record_own_key_generation(
        self,
        user_id: str,
        request_id: str,
        provider: str,
        model: str,
        prompt: str,
        requested_count: int,
        generated_count: int,
        duration_ms: int,
        image_keys: list[str],
        error_code: str | None = None,
    ) -> dict[str, Any]:
        return self.rpc(
            "record_own_key_generation",
            {
                "p_user_id": user_id,
                "p_request_id": request_id,
                "p_provider": provider,
                "p_model": model,
                "p_prompt": prompt,
                "p_requested_count": requested_count,
                "p_generated_count": generated_count,
                "p_duration_ms": duration_ms,
                "p_image_keys": image_keys,
                "p_error_code": error_code,
            },
        )

    def account_snapshot(self, user_id: str) -> dict[str, Any]:
        self.recover_stale_generation_jobs(user_id)
        try:
            return self.rpc("get_account_snapshot", {"p_user_id": user_id})
        except SupabaseError as error:
            # Keep local development usable until the newest migration has been
            # applied. Once installed, the single RPC is the normal fast path.
            if error.code not in {"PGRST202", "42883"}:
                raise

        # The bonus RPC must finish first because it may create the account and
        # transaction. The independent reads then run concurrently; otherwise
        # four sequential Supabase round trips make a fresh login look stalled.
        signup_bonus = self.ensure_signup_bonus(user_id)

        def read_auth_user():
            return self._request("GET", f"/auth/v1/admin/users/{user_id}") or {}

        def read_profile():
            return self._request(
                "GET",
                "/rest/v1/profiles",
                params={"id": f"eq.{user_id}", "select": "id,username,role,status,created_at,last_login_at"},
            )

        def read_account():
            return self._request(
                "GET",
                "/rest/v1/credit_accounts",
                params={"user_id": f"eq.{user_id}", "select": "balance,total_granted,total_spent,total_refunded,updated_at"},
            )

        def read_transactions():
            return self._request(
                "GET",
                "/rest/v1/credit_transactions",
                params={
                    "user_id": f"eq.{user_id}",
                    "select": "id,type,delta,metadata,created_at",
                    "order": "created_at.desc",
                    "limit": "30",
                },
            )

        def read_jobs():
            return self._request(
                "GET",
                "/rest/v1/generation_jobs",
                params={
                    "user_id": f"eq.{user_id}",
                    "select": "id,request_id,billing_mode,provider,model,status,requested_count,generated_count,charged_credits,image_keys,error_code,duration_ms,created_at,settled_at",
                    "order": "created_at.desc",
                    "limit": "50",
                },
            )

        with ThreadPoolExecutor(max_workers=5) as pool:
            auth_user, profile, account, transactions, jobs = pool.map(
                lambda reader: reader(),
                (read_auth_user, read_profile, read_account, read_transactions, read_jobs),
            )

        email_confirmed_at = auth_user.get("email_confirmed_at")
        return {
            "profile": profile[0] if profile else None,
            "email": auth_user.get("email"),
            "email_verified": bool(email_confirmed_at),
            "email_confirmed_at": email_confirmed_at,
            "signup_bonus": signup_bonus,
            "credits": account[0] if account else {"balance": 0, "total_granted": 0, "total_spent": 0, "total_refunded": 0},
            "transactions": transactions or [],
            "jobs": jobs or [],
        }

    def list_jobs(self, user_id: str, offset: int, limit: int) -> list[dict[str, Any]]:
        return self._request(
            "GET",
            "/rest/v1/generation_jobs",
            params={
                "user_id": f"eq.{user_id}",
                "status": "in.(succeeded,refunded)",
                "select": "id,prompt,size:metadata->>size,quality:metadata->>quality,strength:metadata->>strength,requested_count,generated_count,image_keys,provider,model,billing_mode,created_at",
                "order": "created_at.desc",
                "offset": str(offset),
                "limit": str(limit),
            },
        )

    def prompt_history(self, user_id: str, cutoff: str, cursor=None, limit: int = 51) -> list[dict[str, Any]]:
        return self.rpc("get_prompt_history", {"p_user_id": user_id, "p_cutoff": cutoff,
            "p_before": cursor[0] if cursor else None, "p_before_id": cursor[1] if cursor else None, "p_limit": limit})

    def history_preview_jobs(self, user_id: str, job_ids: list[str], cutoff: str) -> list[dict[str, Any]]:
        ids = list(dict.fromkeys(str(uuid.UUID(value)) for value in job_ids))[:50]
        if not ids:
            return []
        return self._request("GET", "/rest/v1/generation_jobs", params={
            "user_id": f"eq.{user_id}", "id": "in.(" + ",".join(ids) + ")",
            "created_at": "gt." + cutoff, "status": "in.(succeeded,refunded)",
            "select": "id,created_at,image_keys", "limit": str(len(ids)),
        }) or []

    def delete_user(self, user_id: str) -> None:
        self._request("DELETE", f"/auth/v1/admin/users/{user_id}")

    def admin_metrics(self, from_date: date, to_date: date) -> dict[str, Any]:
        return self.rpc("get_admin_metrics", {"p_from": from_date.isoformat(), "p_to": to_date.isoformat()})

    def admin_profile(self, user_id: str) -> dict[str, Any]:
        """Read the current role, without fetching transactions or updating the account."""
        rows = self._request("GET", "/rest/v1/profiles", params={
            "id": f"eq.{user_id}", "select": "role,status,deleted_at", "limit": "1",
        })
        return rows[0] if isinstance(rows, list) and rows and isinstance(rows[0], dict) else {}

    def admin_overview_fast(self, from_date: date, to_date: date, search: str = "", limit: int = 100) -> dict[str, Any]:
        try:
            return self.rpc("get_admin_overview_fast", {
                "p_from": from_date.isoformat(), "p_to": to_date.isoformat(),
                "p_search": search[:80], "p_limit": max(1, min(limit, 100)),
            })
        except SupabaseError as error:
            if error.code not in {"PGRST202", "42883"}:
                raise
            return self.admin_console_snapshot(from_date, to_date, search, limit)

    def admin_console_snapshot(self, from_date: date, to_date: date, search: str = "", limit: int = 50) -> dict[str, Any]:
        return self.rpc(
            "get_admin_console_snapshot",
            {
                "p_from": from_date.isoformat(),
                "p_to": to_date.isoformat(),
                "p_search": search[:80],
                "p_limit": max(1, min(limit, 100)),
            },
        )

    def public_announcements(self, limit: int = 5) -> list[dict[str, Any]]:
        result = self.rpc("get_public_announcements", {"p_limit": max(1, min(limit, 20))})
        return result if isinstance(result, list) else []

    def announcement_image(self, announcement_id: str, version: str, *, admin: bool) -> bytes | None:
        result = self.rpc("get_announcement_image", {"p_id": announcement_id, "p_version": version, "p_admin": admin})
        if result is None:
            return None
        if isinstance(result, str):
            try:
                return base64.b64decode("".join(result.split()), validate=True)
            except ValueError:
                pass
        raise SupabaseError("SUPABASE_BAD_RESPONSE", "公告图片暂时无法读取")

    def pending_popup_announcements(self, user_id: str | None) -> list[dict[str, Any]]:
        result = self.rpc("get_pending_popup_announcements", {"p_user_id": user_id})
        if not isinstance(result, list):
            raise SupabaseError("SUPABASE_BAD_RESPONSE", "弹窗公告暂时无法加载")
        return result

    def acknowledge_popup_announcement(self, user_id: str, announcement_id: str) -> dict[str, Any]:
        result = self.rpc("acknowledge_popup_announcement", {"p_user_id": user_id, "p_announcement_id": announcement_id})
        if not isinstance(result, dict) or not isinstance(result.get("ok"), bool):
            raise SupabaseError("SUPABASE_BAD_RESPONSE", "公告已读状态暂时无法确认")
        return result

    def admin_bookkeeping(self, from_date: date, to_date: date) -> dict[str, Any]:
        return self.rpc("get_admin_bookkeeping", {"p_from": from_date.isoformat(), "p_to": to_date.isoformat()})

    def admin_music_overview(self, from_date: date, to_date: date, search: str = "", limit: int = 100) -> dict[str, Any]:
        result = self.rpc("get_admin_music_overview", {"p_from": from_date.isoformat(), "p_to": to_date.isoformat(), "p_search": search[:160], "p_limit": min(max(limit, 1), 100)})
        if not isinstance(result, dict):
            raise SupabaseError("MUSIC_METRICS_UNAVAILABLE", "音乐统计暂时不可用", 503)
        return result

    def admin_ai_chat_overview(self, from_date: date, to_date: date, search: str = "", limit: int = 100) -> dict[str, Any]:
        result = self.rpc("get_admin_ai_chat_overview", {
            "p_from": from_date.isoformat(), "p_to": to_date.isoformat(),
            "p_search": search[:160], "p_limit": min(max(limit, 1), 100),
        })
        if not isinstance(result, dict) or not isinstance(result.get("metrics"), dict):
            raise SupabaseError("AI_CHAT_METRICS_UNAVAILABLE", "AI 对话统计暂时不可用", 503)
        return result

    def admin_studio_overview(self, kind: str, from_date: date, to_date: date, search: str = "", limit: int = 100) -> dict[str, Any]:
        if kind not in ("3d", "game"):
            raise SupabaseError("METRICS_SECTION_INVALID", "无效的统计类型", 400)
        result = self.rpc("get_admin_studio_overview", {
            "p_kind": kind, "p_from": from_date.isoformat(), "p_to": to_date.isoformat(),
            "p_search": search[:160], "p_limit": min(max(limit, 1), 100),
        })
        if not isinstance(result, dict) or not isinstance(result.get("metrics"), dict):
            raise SupabaseError("STUDIO_METRICS_UNAVAILABLE", "创作统计暂时不可用", 503)
        return result

    def admin_ppt_overview(self, from_date: date, to_date: date, search: str = "", limit: int = 100) -> dict[str, Any]:
        result = self.rpc("get_admin_ppt_overview", {
            "p_from": from_date.isoformat(), "p_to": to_date.isoformat(),
            "p_search": search[:160], "p_limit": min(max(limit, 1), 100),
        })
        if not isinstance(result, dict) or not isinstance(result.get("metrics"), dict):
            raise SupabaseError("PPT_METRICS_UNAVAILABLE", "PPT 统计暂时不可用", 503)
        return result

    def admin_audio_overview(self, from_date: date, to_date: date, search: str = "", limit: int = 100) -> dict[str, Any]:
        result = self.rpc("get_admin_seed_audio_overview", {
            "p_from": from_date.isoformat(), "p_to": to_date.isoformat(),
            "p_search": search[:160], "p_limit": min(max(limit, 1), 100),
        })
        if not isinstance(result, dict) or not isinstance(result.get("metrics"), dict):
            raise SupabaseError("AUDIO_METRICS_UNAVAILABLE", "音频统计暂时不可用", 503)
        return result

    def save_admin_bookkeeping(self, admin_user_id: str, scope: str, stat_date: str | None,
                               recharge_text: str, cost_text: str, note: str, revision: int) -> dict[str, Any]:
        return self.rpc("save_admin_bookkeeping", {
            "p_admin_user_id": admin_user_id, "p_scope": scope, "p_date": stat_date,
            "p_recharge_text": recharge_text, "p_cost_text": cost_text,
            "p_note": note, "p_revision": revision,
        })

    def admin_announcements(self, search: str = "", status: str = "all", limit: int = 100) -> list[dict[str, Any]]:
        result = self.rpc(
            "get_admin_announcements",
            {"p_search": search[:80], "p_status": status, "p_limit": max(1, min(limit, 200))},
        )
        return result if isinstance(result, list) else []

    def _save_announcement(self, rpc_name: str, payload: dict[str, Any], image_base64: str | None, images: list[str] | None) -> dict[str, Any]:
        if images is not None:
            return self.rpc("save_announcement_images", {**payload, "p_id": payload.get("p_id"), "p_images": images})
        if image_base64 is None:
            return self.rpc(rpc_name, payload)
        return self.rpc("save_announcement_with_image", {**payload, "p_id": payload.get("p_id"), "p_image_base64": image_base64})

    def create_announcement(
        self,
        admin_user_id: str,
        title: str,
        content: str,
        announcement_type: str,
        status: str,
        is_pinned: bool,
        starts_at: str | None,
        ends_at: str | None,
        is_popup: bool = False,
        *,
        image_base64: str | None = None,
        images: list[str] | None = None,
    ) -> dict[str, Any]:
        return self._save_announcement(
            "create_announcement",
            {
                "p_admin_user_id": admin_user_id,
                "p_title": title,
                "p_content": content,
                "p_announcement_type": announcement_type,
                "p_status": status,
                "p_is_pinned": is_pinned,
                "p_starts_at": starts_at,
                "p_ends_at": ends_at,
                "p_is_popup": is_popup,
            },
            image_base64, images,
        )

    def update_announcement(
        self,
        admin_user_id: str,
        announcement_id: str,
        title: str,
        content: str,
        announcement_type: str,
        status: str,
        is_pinned: bool,
        starts_at: str | None,
        ends_at: str | None,
        is_popup: bool | None = None,
        *,
        image_base64: str | None = None,
        images: list[str] | None = None,
    ) -> dict[str, Any]:
        return self._save_announcement(
            "update_announcement",
            {
                "p_admin_user_id": admin_user_id,
                "p_id": announcement_id,
                "p_title": title,
                "p_content": content,
                "p_announcement_type": announcement_type,
                "p_status": status,
                "p_is_pinned": is_pinned,
                "p_starts_at": starts_at,
                "p_ends_at": ends_at,
                "p_is_popup": is_popup,
            },
            image_base64, images,
        )

    def delete_announcement(self, admin_user_id: str, announcement_id: str) -> dict[str, Any]:
        return self.rpc(
            "delete_announcement",
            {"p_admin_user_id": admin_user_id, "p_id": announcement_id},
        )

    def admin_adjust_credits(self, admin_user_id: str, user_id: str, delta: str, reason: str, idempotency_key: str) -> dict[str, Any]:
        return self.rpc(
            "admin_adjust_credit_amount",
            {
                "p_admin_user_id": admin_user_id,
                "p_user_id": user_id,
                "p_delta": delta,
                "p_reason": reason[:240],
                "p_idempotency_key": idempotency_key,
            },
        )

    def get_credit_settings(self) -> dict[str, Any]:
        return self.rpc("get_credit_settings", {})

    def update_signup_bonus_credits(self, admin_user_id: str, credits: int, reason: str) -> dict[str, Any]:
        return self.rpc(
            "update_signup_bonus_credits",
            {
                "p_admin_user_id": admin_user_id,
                "p_credits": credits,
                "p_reason": reason[:240],
            },
        )

    def create_credit_order(
        self,
        user_id: str,
        channel: str,
        amount_fen: int,
        credits: int,
        out_trade_no: str,
        expires_at: str,
    ) -> dict[str, Any]:
        rows = self._request(
            "POST",
            "/rest/v1/credit_orders",
            params={"on_conflict": "out_trade_no"},
            body={
                "user_id": user_id,
                "channel": channel,
                "amount_fen": amount_fen,
                "credits": credits,
                "out_trade_no": out_trade_no,
                "status": "pending",
                "expires_at": expires_at,
            },
            headers={"Prefer": "return=representation,resolution=ignore-duplicates"},
        )
        return rows[0] if isinstance(rows, list) and rows else {}

    def update_credit_order_payment(self, order_id: str, **fields: Any) -> dict[str, Any]:
        rows = self._request(
            "PATCH",
            "/rest/v1/credit_orders",
            params={"id": f"eq.{order_id}"},
            body=fields,
            headers={"Prefer": "return=representation"},
        )
        return rows[0] if isinstance(rows, list) and rows else {}

    def get_credit_order(self, user_id: str, order_id: str) -> dict[str, Any] | None:
        rows = self._request(
            "GET",
            "/rest/v1/credit_orders",
            params={
                "id": f"eq.{order_id}",
                "user_id": f"eq.{user_id}",
                "select": "id,channel,amount_fen,credits,out_trade_no,status,code_url,payment_url,expires_at,paid_at,created_at",
                "limit": "1",
            },
        )
        return rows[0] if isinstance(rows, list) and rows else None

    def complete_credit_order(
        self, out_trade_no: str, provider_trade_no: str, paid_amount_fen: int, metadata: dict[str, Any] | None = None
    ) -> dict[str, Any]:
        return self.rpc(
            "complete_credit_order",
            {
                "p_out_trade_no": out_trade_no,
                "p_provider_trade_no": provider_trade_no,
                "p_paid_amount_fen": paid_amount_fen,
                "p_metadata": metadata or {},
            },
        )


def utc_milliseconds_since(start_time: float) -> int:
    return max(0, round((time.monotonic() - start_time) * 1000))
