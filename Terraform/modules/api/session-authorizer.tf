resource "aws_apigatewayv2_authorizer" "session_cookie" {
  api_id                            = aws_apigatewayv2_api.zerefapi.id
  name                              = "TaskflowSessionCookieAuthorizer"
  authorizer_type                   = "REQUEST"
  authorizer_uri                    = "arn:aws:apigateway:${var.region}:lambda:path/2015-03-31/functions/arn:aws:lambda:${var.region}:${var.account_id}:function:${var.TokenHandlerCognito_function_name}/invocations"
  authorizer_payload_format_version = "2.0"
  enable_simple_responses            = true
  authorizer_result_ttl_in_seconds  = 0
  identity_sources                  = ["$request.header.Cookie"]
}
