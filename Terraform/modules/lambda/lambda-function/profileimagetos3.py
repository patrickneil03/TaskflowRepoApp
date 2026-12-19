import json
import boto3
import os

s3 = boto3.client('s3')
BUCKET = os.environ.get("PROFILE_BUCKET")
ALLOWED_ORIGIN = os.environ.get("ALLOWED_ORIGIN")

def lambda_handler(event, context):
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
        # Read HTTP Method safely from HTTP API v2 payload format
        http_method = event.get("requestContext", {}).get("http", {}).get("method", "GET")
        
        if http_method == "OPTIONS":
            return {
                "statusCode": 200,
                "headers": cors_headers,
                "body": json.dumps({"message": "CORS preflight passed"})
            }

        if http_method == "POST":
            return handle_presigned_upload_url(event, cors_headers)
        if http_method == "GET":
            return handle_presigned_download_url(event, cors_headers)
        else:
            return create_response(405, {"error": "Method not allowed"}, cors_headers)
            
    except Exception as e:
        print(f"Error in handler: {str(e)}")
        return create_response(500, {"error": f"Internal Server Error: {str(e)}"}, cors_headers)

def create_response(status_code, body, headers):
    return {
        "statusCode": status_code,
        "headers": headers,
        "body": json.dumps(body)
    }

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
    try:
        username = get_authorized_username(event)
        if not username:
            return create_response(403, {"error": "Unauthorized"}, headers)

        key = f"profiles/{username}.jpg"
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
    except Exception as e:
        print(f"Presigned Profile Read URL Error: {str(e)}")
        return create_response(500, {"error": "Failed to generate profile image URL"}, headers)

def handle_presigned_upload_url(event, headers):
    try:
        body = json.loads(event.get("body", "{}"))
        username = body.get("username")

        # Access authorizer claims safely from HTTP API v2 format
        username_from_token = get_authorized_username(event)

        if not username_from_token or username_from_token != username:
            return create_response(403, {"error": "Unauthorized. Username mismatch."}, headers)

        # Aligned path pattern
        key = f"profiles/{username}.jpg"
        
        # 🎯 FIXED: Appended CacheControl parameter to the signature logic
        presigned_url = s3.generate_presigned_url(
            'put_object',
            Params={
                'Bucket': BUCKET,
                'Key': key,
                'ContentType': "image/jpeg",
                'CacheControl': 'max-age=0, must-revalidate, no-cache' # ⚠️ Must strictly match frontend's PUT request headers!
            },
            ExpiresIn=300  # 5 minutes
        )
        return create_response(200, {"uploadUrl": presigned_url}, headers)
        
    except Exception as e:
        print(f"Presigned Upload URL Error: {str(e)}")
        return create_response(500, {"error": f"Failed to generate upload URL: {str(e)}"}, headers)
