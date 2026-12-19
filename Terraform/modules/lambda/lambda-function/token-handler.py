import base64
import json
import logging
import os
import secrets
import time
import urllib.parse
import urllib.request
from http.cookies import SimpleCookie

import boto3


logger = logging.getLogger()
logger.setLevel(logging.INFO)

dynamodb = boto3.resource("dynamodb")

COOKIE_NAME = "__Host-taskflow_session"
COOKIE_MAX_AGE = int(os.environ.get("SESSION_TTL_SECONDS", "2592000"))
SESSION_TABLE_NAME = os.environ.get("SESSION_TABLE")
COGNITO_DOMAIN = (
    os.environ.get("CUSTOM_COGNITO_DOMAIN", "")
    .strip()
    .removeprefix("https://")
    .removeprefix("http://")
    .rstrip("/")
)
CLIENT_ID = os.environ.get("CLIENT_ID")
CLIENT_SECRET = os.environ.get("CLIENT_SECRET")
REDIRECT_URI = os.environ.get("REDIRECT_URI", "").strip()
ALLOWED_ORIGIN = os.environ.get("ALLOWED_ORIGIN", "").rstrip("/")


def get_session_table():
    if not SESSION_TABLE_NAME:
        raise RuntimeError("Session storage is not configured")
    return dynamodb.Table(SESSION_TABLE_NAME)


def get_request_parts(event):
    request_context = event.get("requestContext", {})
    method = request_context.get("http", {}).get("method") or event.get("httpMethod", "")
    route_key = event.get("routeKey", "")
    path = route_key.split(" ", 1)[1] if " " in route_key else event.get("rawPath", "")
    headers = {key.lower(): value for key, value in event.get("headers", {}).items()}

    # HTTP API payload format 2.0 exposes request cookies in a top-level
    # `cookies` array. Normalize them so both the Lambda authorizer and the
    # token/session routes can use the same cookie parser.
    request_cookies = event.get("cookies")
    if isinstance(request_cookies, list) and request_cookies:
        headers["cookie"] = "; ".join(
            cookie for cookie in request_cookies if isinstance(cookie, str)
        )

    return method.upper(), path, headers


def response(status_code, body, cookies=None):
    headers = {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        "Pragma": "no-cache",
        "Vary": "Origin",
    }
    if ALLOWED_ORIGIN:
        headers["Access-Control-Allow-Origin"] = ALLOWED_ORIGIN
        headers["Access-Control-Allow-Credentials"] = "true"
        headers["Access-Control-Allow-Headers"] = "Content-Type, X-CSRF-Token"
        headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"

    result = {"statusCode": status_code, "headers": headers, "body": json.dumps(body)}
    if cookies:
        # HTTP API payload format 2.0 emits each entry as a separate Set-Cookie header.
        result["cookies"] = cookies
    return result


def session_cookie(session_id, max_age=COOKIE_MAX_AGE):
    return (
        f"{COOKIE_NAME}={session_id}; Max-Age={max_age}; Path=/; "
        "Secure; HttpOnly; SameSite=None"
    )


def expired_session_cookie():
    return f"{COOKIE_NAME}=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=None"


def origin_is_allowed(headers):
    origin = headers.get("origin", "").rstrip("/")
    return bool(ALLOWED_ORIGIN) and secrets.compare_digest(origin, ALLOWED_ORIGIN)


def parse_body(event):
    body = event.get("body") or "{}"
    if event.get("isBase64Encoded"):
        body = base64.b64decode(body, validate=True).decode("utf-8")
    if len(body) > 16384:
        raise ValueError("Request body is too large")
    parsed = json.loads(body)
    if not isinstance(parsed, dict):
        raise ValueError("Request body must be a JSON object")
    return parsed


def parse_cookie(headers):
    cookie = SimpleCookie()
    cookie.load(headers.get("cookie", ""))
    morsel = cookie.get(COOKIE_NAME)
    return morsel.value if morsel else None


def decode_id_token_profile(id_token):
    """Read display claims from Cognito's TLS-protected token response.

    These claims are used only as profile data. API authorization must validate
    the server-side session and must not trust browser-supplied profile fields.
    """
    parts = id_token.split(".")
    if len(parts) != 3:
        raise ValueError("Invalid ID token response")
    payload = parts[1] + "=" * (-len(parts[1]) % 4)
    claims = json.loads(base64.urlsafe_b64decode(payload.encode("ascii")))
    username = claims.get("cognito:username") or claims.get("sub")
    if not username:
        raise ValueError("ID token is missing a user identifier")
    return {
        "userId": username,
        "username": claims.get("cognito:username") or username,
        "email": claims.get("email", ""),
    }


def cognito_token_request(form_data):
    if not COGNITO_DOMAIN or not CLIENT_ID:
        raise RuntimeError("Cognito token endpoint is not configured")

    request = urllib.request.Request(
        f"https://{COGNITO_DOMAIN}/oauth2/token",
        data=urllib.parse.urlencode(form_data).encode("utf-8"),
        headers={"Content-Type": "application/x-www-form-urlencoded"},
    )
    with urllib.request.urlopen(request, timeout=8) as result:
        token_response = json.loads(result.read().decode("utf-8"))
    if not isinstance(token_response, dict):
        raise ValueError("Invalid response from Cognito")
    return token_response


def exchange_code(event):
    if not REDIRECT_URI:
        raise RuntimeError("OAuth redirect URI is not configured")
    body = parse_body(event)
    code = body.get("code")
    if not isinstance(code, str) or not code:
        return response(400, {"error": "Authorization code is required"})

    form_data = {
        "grant_type": "authorization_code",
        "client_id": CLIENT_ID,
        "redirect_uri": REDIRECT_URI,
        "code": code,
    }
    if CLIENT_SECRET:
        form_data["client_secret"] = CLIENT_SECRET

    token_response = cognito_token_request(form_data)
    id_token = token_response.get("id_token")
    refresh_token = token_response.get("refresh_token")
    if not id_token or not refresh_token:
        raise ValueError("Cognito response is missing required tokens")

    profile = decode_id_token_profile(id_token)
    session_id = secrets.token_urlsafe(32)
    expires_at = int(time.time()) + COOKIE_MAX_AGE
    get_session_table().put_item(Item={
        "sessionId": session_id,
        "userId": profile["userId"],
        "username": profile["username"],
        "email": profile["email"],
        "idToken": id_token,
        "refreshToken": refresh_token,
        "expiresAt": expires_at,
        "ttl": expires_at,
    })

    return response(
        200,
        {"authenticated": True, "user": {
            "username": profile["username"],
            "email": profile["email"],
        }},
        cookies=[session_cookie(session_id)],
    )


def load_session(headers):
    session_id = parse_cookie(headers)
    if not session_id:
        return None

    result = get_session_table().get_item(
        Key={"sessionId": session_id},
        ConsistentRead=True,
    )
    item = result.get("Item")
    if not item or int(item.get("expiresAt", 0)) <= int(time.time()):
        if item:
            get_session_table().delete_item(Key={"sessionId": session_id})
        return None
    return item


def public_profile(item):
    return {
        "username": item.get("username", ""),
        "email": item.get("email", ""),
    }


def get_session(headers):
    item = load_session(headers)
    if not item:
        return response(401, {"authenticated": False})
    return response(200, {"authenticated": True, "user": public_profile(item)})


def refresh_session(headers):
    item = load_session(headers)
    if not item:
        return response(401, {"error": "Session expired"}, cookies=[expired_session_cookie()])

    form_data = {
        "grant_type": "refresh_token",
        "client_id": CLIENT_ID,
        "refresh_token": item["refreshToken"],
    }
    if CLIENT_SECRET:
        form_data["client_secret"] = CLIENT_SECRET

    token_response = cognito_token_request(form_data)
    id_token = token_response.get("id_token")
    if not id_token:
        raise ValueError("Cognito response is missing an ID token")

    now = int(time.time())
    expires_at = int(item["expiresAt"])
    rotated_refresh_token = token_response.get("refresh_token")
    if rotated_refresh_token:
        # Extend the absolute session only when Cognito rotates the refresh token.
        expires_at = now + COOKIE_MAX_AGE

    remaining_seconds = expires_at - now
    if remaining_seconds <= 0:
        get_session_table().delete_item(Key={"sessionId": parse_cookie(headers)})
        return response(401, {"error": "Session expired"}, cookies=[expired_session_cookie()])

    updated = {
        **item,
        "idToken": id_token,
        "expiresAt": expires_at,
        "ttl": expires_at,
    }
    if rotated_refresh_token:
        updated["refreshToken"] = rotated_refresh_token
    get_session_table().put_item(Item=updated)

    return response(
        200,
        {"authenticated": True, "user": public_profile(updated)},
        cookies=[session_cookie(parse_cookie(headers), remaining_seconds)],
    )


def logout(headers):
    session_id = parse_cookie(headers)
    if session_id:
        get_session_table().delete_item(Key={"sessionId": session_id})
    return response(200, {"authenticated": False}, cookies=[expired_session_cookie()])


def authorize_session(event):
    method, _, headers = get_request_parts(event)
    if method in {"POST", "PUT", "PATCH", "DELETE"} and not origin_is_allowed(headers):
        return {"isAuthorized": False}

    item = load_session(headers)
    if not item:
        return {"isAuthorized": False}

    return {
        "isAuthorized": True,
        "context": {
            "userId": str(item.get("userId", "")),
            "username": str(item.get("username", "")),
        },
    }


def lambda_handler(event, context):
    if event.get("type") == "REQUEST":
        try:
            return authorize_session(event)
        except Exception as error:
            logger.error("Session authorization failed (%s)", type(error).__name__)
            return {"isAuthorized": False}

    method, path, headers = get_request_parts(event)

    if method == "OPTIONS":
        return response(204, {})

    if path in ("/token", "/session", "/refresh", "/logout") and not origin_is_allowed(headers):
        return response(403, {"error": "Origin not allowed"})

    try:
        if path == "/token" and method == "POST":
            return exchange_code(event)
        if path == "/session" and method == "GET":
            return get_session(headers)
        if path == "/refresh" and method == "POST":
            return refresh_session(headers)
        if path == "/logout" and method == "POST":
            return logout(headers)
        return response(404, {"error": "Route not found"})
    except (json.JSONDecodeError, UnicodeDecodeError, ValueError):
        return response(400, {"error": "Invalid request"})
    except Exception as error:
        # Do not log request bodies, OAuth codes, cookies, or Cognito tokens.
        reference_id = getattr(context, "aws_request_id", None) or secrets.token_hex(8)
        logger.error(
            "Authentication operation failed: method=%s reference_id=%s error_type=%s",
            method,
            reference_id,
            type(error).__name__,
        )
        return response(
            502,
            {
                "error": "Authentication service unavailable",
                "referenceId": reference_id,
            },
        )
