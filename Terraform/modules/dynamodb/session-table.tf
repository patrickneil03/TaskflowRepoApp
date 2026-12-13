resource "aws_dynamodb_table" "auth_sessions" {
  name         = var.session_auth_table_name
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "sessionId"

  attribute {
    name = "sessionId"
    type = "S"
  }

  ttl {
    attribute_name = "ttl"
    enabled        = true
  }

  server_side_encryption {
    enabled = true
  }

  tags = {
    Name        = "taskflow-auth-sessions-${var.environment}"
    Environment = var.environment
    Purpose     = "AuthenticationSessions"
  }
}
