output "website_url" {
  description = "The HTTPS URL of the website"
  value       = "https://${var.domain_name}"
}

output "s3_bucket_name" {
  description = "Name of the S3 bucket hosting the website"
  value       = aws_s3_bucket.website.id
}

output "cloudfront_distribution_id" {
  description = "CloudFront distribution ID"
  value       = aws_cloudfront_distribution.website.id
}

output "cloudfront_domain_name" {
  description = "CloudFront distribution domain name"
  value       = aws_cloudfront_distribution.website.domain_name
}

output "acm_certificate_arn" {
  description = "ARN of the ACM certificate"
  value       = aws_acm_certificate.website.arn
}

output "git_proxy_endpoint" {
  description = "HTTPS endpoint for the SimiaCryptus Git Smart-HTTP proxy"
  value       = "https://${var.domain_name}/git"
}

output "git_proxy_function_name" {
  description = "Lambda function name for the Git Smart-HTTP proxy"
  value       = aws_lambda_function.git_proxy.function_name
}

output "git_proxy_function_arn" {
  description = "Lambda function ARN for the Git Smart-HTTP proxy"
  value       = aws_lambda_function.git_proxy.arn
}
