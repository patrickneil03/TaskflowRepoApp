resource "aws_iam_role" "eventbridge_invoke_lambda" {
  name = "EventBridgeInvokeDeadlineNotifier"

  assume_role_policy = jsonencode({
    Version = "2012-10-17",
    Statement = [{
      Action    = "sts:AssumeRole",
      Effect    = "Allow",
      Principal = {
        Service = "scheduler.amazonaws.com"
      }
    }]
  })
}

resource "aws_iam_role_policy" "eventbridge_lambda_invoke" {
  name = "EventBridgeInvokeDeadlineNotifierPolicy"
  role = aws_iam_role.eventbridge_invoke_lambda.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = "lambda:InvokeFunction"
        Resource = "arn:aws:lambda:${var.region}:${var.account_id}:function:NotificationHandler"
      }
    ]
  })
}
