locals {
  proxy_function_name = "${replace(var.domain_name, ".", "-")}-git-proxy"
}

resource "random_password" "origin_verify" {
  length  = 32
  special = false
}

data "archive_file" "git_proxy" {
  type        = "zip"
  source_file = "${path.module}/lambda/git-proxy.mjs"
  output_path = "${path.module}/.build/git-proxy.zip"
}

resource "aws_iam_role" "git_proxy" {
  name = "${local.proxy_function_name}-role"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Action = "sts:AssumeRole"
        Effect = "Allow"
        Principal = {
          Service = "lambda.amazonaws.com"
        }
      }
    ]
  })
}

resource "aws_iam_role_policy_attachment" "git_proxy_logs" {
  role       = aws_iam_role.git_proxy.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_cloudwatch_log_group" "git_proxy" {
  name              = "/aws/lambda/${local.proxy_function_name}"
  retention_in_days = 14
}

resource "aws_lambda_function" "git_proxy" {
  function_name                  = local.proxy_function_name
  role                           = aws_iam_role.git_proxy.arn
  runtime                        = "nodejs22.x"
  architectures                  = ["arm64"]
  handler                        = "git-proxy.handler"
  filename                       = data.archive_file.git_proxy.output_path
  source_code_hash               = data.archive_file.git_proxy.output_base64sha256
  memory_size                    = 256
  timeout                        = 60
  reserved_concurrent_executions = var.proxy_reserved_concurrency

  environment {
    variables = {
      ALLOWED_GITHUB_OWNERS = join(",", var.allowed_github_owners)
      ALLOWED_ORIGINS       = "https://${var.domain_name}"
      ALLOW_GIT_PUSH        = tostring(var.allow_git_push)
      ORIGIN_VERIFY_SECRET  = random_password.origin_verify.result
    }
  }

  depends_on = [
    aws_cloudwatch_log_group.git_proxy,
    aws_iam_role_policy_attachment.git_proxy_logs,
  ]
}

resource "aws_lambda_function_url" "git_proxy" {
  function_name      = aws_lambda_function.git_proxy.function_name
  authorization_type = "NONE"
  invoke_mode        = "RESPONSE_STREAM"

  cors {
    allow_origins     = ["https://${var.domain_name}"]
    allow_methods     = ["GET", "POST"]
    allow_headers     = ["content-type", "git-protocol", "authorization", "accept"]
    expose_headers    = ["content-type", "cache-control", "x-final-url"]
    max_age           = 600
    allow_credentials = false
  }
}

resource "aws_lambda_permission" "git_proxy_invoke_function" {
  statement_id  = "FunctionURLAllowPublicInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.git_proxy.function_name
  principal     = "*"
}
