variable "domain_name" {
  description = "The full domain name for the website"
  type        = string
  default     = "git.cognotik.com"
}

variable "hosted_zone_id" {
  description = "Route53 hosted zone ID"
  type        = string
  default     = "Z07503642SI78TKFLN23D"
}

variable "hosted_zone_name" {
  description = "Route53 hosted zone name"
  type        = string
  default     = "cognotik.com"
}

variable "aws_region" {
  description = "Primary AWS region for resources"
  type        = string
  default     = "us-east-1"
}

variable "allowed_github_owners" {
  description = "GitHub owners/organizations allowed through the Smart-HTTP CORS proxy"
  type        = list(string)
  default     = ["SimiaCryptus"]
}

variable "allow_git_push" {
  description = "Whether to allow authenticated git-receive-pack (push) traffic through the proxy"
  type        = bool
  default     = false
}

variable "proxy_reserved_concurrency" {
  description = "Reserved concurrent executions cap for the Git proxy Lambda (cost/abuse guardrail)"
  type        = number
  default     = 10
}
