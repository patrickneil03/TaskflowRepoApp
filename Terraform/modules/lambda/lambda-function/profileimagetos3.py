import io
import json
import logging
import os
import re
import uuid
import warnings
from urllib.parse import unquote_plus

import boto3
from botocore.exceptions import ClientError
from PIL import Image, UnidentifiedImageError

s3 = boto3.client("s3")
logger = logging.getLogger()
logger.setLevel(logging.INFO)

BUCKET = os.environ["PROFILE_BUCKET"]
ALLOWED_ORIGIN = os.environ.get("ALLOWED_ORIGIN")
MAX_UPLOAD_BYTES = 5 * 1024 * 1024
MAX_IMAGE_PIXELS = 25_000_000
ALLOWED_CONTENT_TYPES = {
    "image/jpeg": {"JPEG"},
    "image/png": {"PNG"},
    "image/webp": {"WEBP"},
}
USERNAME_PATTERN = re.compile(r"[A-Za-z0-9_+=,.@-]{1,128}\Z")
Image.MAX_IMAGE_PIXELS = MAX_IMAGE_PIXELS
warnings.simplefilter("error", Image.DecompressionBombWarning)


def lambda_handler(event, context):
    # The same function handles authenticated API calls and S3 staging events.
    if event.get("Records") and event["Records"][0].get("eventSource") == "aws:s3":
        process_staged_uploads(event)
        return {"statusCode": 200}

    cors_headers = {
        "Access-Control-Allow-Methods": "OPTIONS, GET, POST",
        "Access-Control-Allow-Headers": "Content-Type, X-CSRF-Token",
        "Cache-Control": "no-store, private",
    }
    if ALLOWED_ORIGIN:
        cors_headers["Access-Control-Allow-Origin"] = ALLOWED_ORIGIN
        cors_headers["Access-Control-Allow-Credentials"] = "true"
        cors_headers["Vary"] = "Origin"

    try:
        http_method = event.get("requestContext", {}).get("http", {}).get("method", "GET")
        if http_method == "OPTIONS":
            return create_response(200, {"message": "CORS preflight passed"}, cors_headers)
        if http_method == "POST":
            return handle_presigned_upload_url(event, cors_headers)
        if http_method == "GET":
            return handle_presigned_download_url(event, cors_headers)
        return create_response(405, {"error": "Method not allowed"}, cors_headers)
    except Exception:
        logger.exception("Profile image API request failed")
        return create_response(500, {"error": "Internal server error"}, cors_headers)


def create_response(status_code, body, headers):
    return {"statusCode": status_code, "headers": headers, "body": json.dumps(body)}


def get_authorized_username(event):
    authorizer = event.get("requestContext", {}).get("authorizer", {})
    jwt_claims = authorizer.get("jwt", {}).get("claims", {})
    session_claims = authorizer.get("lambda", {})
    return (
        jwt_claims.get("cognito:username")
        or authorizer.get("claims", {}).get("cognito:username")
        or session_claims.get("username")
    )


def handle_presigned_download_url(event, headers):
    username = get_authorized_username(event)
    if not username or not USERNAME_PATTERN.fullmatch(username):
        return create_response(403, {"error": "Unauthorized"}, headers)

    key = f"profiles/{username}.jpg"
    try:
        s3.head_object(Bucket=BUCKET, Key=key)
        presigned_url = s3.generate_presigned_url(
            "get_object",
            Params={
                "Bucket": BUCKET,
                "Key": key,
                "ResponseCacheControl": "private, no-store",
            },
            ExpiresIn=300,
        )
        return create_response(200, {"imageUrl": presigned_url}, headers)
    except ClientError as error:
        if error.response.get("Error", {}).get("Code") in {"404", "NoSuchKey", "NotFound"}:
            return create_response(404, {"error": "Profile image is not ready"}, headers)
        logger.exception("Could not generate profile image URL")
        return create_response(500, {"error": "Failed to generate profile image URL"}, headers)


def handle_presigned_upload_url(event, headers):
    try:
        body = json.loads(event.get("body") or "{}")
    except (TypeError, json.JSONDecodeError):
        return create_response(400, {"error": "Invalid JSON body"}, headers)

    username = body.get("username")
    content_type = body.get("contentType")
    if not isinstance(username, str) or not USERNAME_PATTERN.fullmatch(username):
        return create_response(400, {"error": "Invalid username"}, headers)

    username_from_token = get_authorized_username(event)
    if not username_from_token or username_from_token != username:
        return create_response(403, {"error": "Unauthorized"}, headers)
    if content_type not in ALLOWED_CONTENT_TYPES:
        return create_response(400, {"error": "Choose a JPEG, PNG, or WebP image"}, headers)

    key = f"staging/{username}/{uuid.uuid4()}.upload"
    try:
        post = s3.generate_presigned_post(
            Bucket=BUCKET,
            Key=key,
            Fields={"Content-Type": content_type},
            Conditions=[
                {"Content-Type": content_type},
                ["content-length-range", 1, MAX_UPLOAD_BYTES],
            ],
            ExpiresIn=300,
        )
        return create_response(
            200,
            {"uploadUrl": post["url"], "uploadFields": post["fields"]},
            headers,
        )
    except Exception:
        logger.exception("Could not create profile image upload authorization")
        return create_response(500, {"error": "Failed to prepare profile image upload"}, headers)


def process_staged_uploads(event):
    for record in event["Records"]:
        bucket = record["s3"]["bucket"]["name"]
        key = unquote_plus(record["s3"]["object"]["key"])
        match = re.fullmatch(r"staging/([A-Za-z0-9_+=,.@-]{1,128})/[0-9a-f-]{36}\.upload", key)
        if bucket != BUCKET or not match:
            logger.warning("Ignoring unexpected staging object key")
            continue

        username = match.group(1)
        try:
            validate_and_store_image(key, username)
        except (
            UnidentifiedImageError,
            OSError,
            ValueError,
            Image.DecompressionBombError,
            Image.DecompressionBombWarning,
        ):
            logger.warning("Rejecting invalid profile image for user %s", username)
            s3.delete_object(Bucket=BUCKET, Key=key)
        except Exception:
            # Raise to let S3/Lambda retry transient storage or processing failures.
            logger.exception("Profile image processing failed for user %s", username)
            raise


def validate_and_store_image(staging_key, username):
    response = s3.get_object(Bucket=BUCKET, Key=staging_key)
    if response["ContentLength"] < 1 or response["ContentLength"] > MAX_UPLOAD_BYTES:
        s3.delete_object(Bucket=BUCKET, Key=staging_key)
        return

    raw_bytes = response["Body"].read(MAX_UPLOAD_BYTES + 1)
    if len(raw_bytes) > MAX_UPLOAD_BYTES:
        s3.delete_object(Bucket=BUCKET, Key=staging_key)
        return

    with Image.open(io.BytesIO(raw_bytes)) as source:
        if source.format not in {"JPEG", "PNG", "WEBP"}:
            raise UnidentifiedImageError("Unsupported image format")
        if source.width * source.height > MAX_IMAGE_PIXELS:
            raise ValueError("Image dimensions exceed limit")
        source.verify()

    # Decode again and encode a fresh JPEG so untrusted original bytes are not served.
    with Image.open(io.BytesIO(raw_bytes)) as source:
        source.load()
        if source.mode in {"RGBA", "LA"} or "transparency" in source.info:
            rgba = source.convert("RGBA")
            clean_image = Image.new("RGB", rgba.size, "white")
            clean_image.paste(rgba, mask=rgba.getchannel("A"))
        else:
            clean_image = source.convert("RGB")

        clean_image.thumbnail((1024, 1024), Image.Resampling.LANCZOS)

        clean_bytes = io.BytesIO()
        clean_image.save(clean_bytes, format="JPEG", quality=88, optimize=True)
        clean_image.close()

    if clean_bytes.tell() > MAX_UPLOAD_BYTES:
        raise ValueError("Re-encoded image exceeds size limit")

    s3.put_object(
        Bucket=BUCKET,
        Key=f"profiles/{username}.jpg",
        Body=clean_bytes.getvalue(),
        ContentType="image/jpeg",
        CacheControl="max-age=0, must-revalidate, no-cache",
    )
    s3.delete_object(Bucket=BUCKET, Key=staging_key)
