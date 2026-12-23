# Security headers and CSP for git.cognotik.com (Git Tools gateway, docs, demos, and GitScope PWA)
resource "aws_cloudfront_response_headers_policy" "security_headers" {
  name    = "${replace(var.domain_name, ".", "-")}-security-headers"
  comment = "Security headers and CSP for ${var.domain_name}"

  security_headers_config {
    content_security_policy {
      content_security_policy = "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; img-src 'self' data: blob: https://*.cognotik.com https://avatars.githubusercontent.com https://github.com https://img.shields.io; media-src 'self' data: blob: https://*.cognotik.com; worker-src 'self' blob:; connect-src 'self' blob: data: https://*.cognotik.com https://api.github.com https://github.com; frame-src 'self' blob: https://*.cognotik.com; object-src 'none'; base-uri 'self'; frame-ancestors 'self'"
      override                = true
    }

    strict_transport_security {
      access_control_max_age_sec = 31536000
      include_subdomains         = true
      override                   = true
    }

    content_type_options {
      override = true
    }

    referrer_policy {
      referrer_policy = "strict-origin-when-cross-origin"
      override        = true
    }
  }

  custom_headers_config {
    items {
      header   = "Permissions-Policy"
      value    = "camera=(), microphone=(), geolocation=()"
      override = true
    }
  }
}
