# Origin Access Control for secure S3 access
resource "aws_cloudfront_origin_access_control" "website" {
  name                              = "${var.domain_name}-oac"
  description                       = "OAC for ${var.domain_name}"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

# CloudFront Function to route gateway pages, tool roots/demos, and /scope/ PWA
resource "aws_cloudfront_function" "rewrite_index" {
  name    = "${replace(var.domain_name, ".", "-")}-rewrite-index"
  runtime = "cloudfront-js-2.0"
  comment = "Redirect legacy /docs and /demos URLs; route /<tool>/ and /scope/ SPA"
  publish = true
  code    = <<-EOT
    function redirect(location) {
      return {
        statusCode: 301,
        statusDescription: 'Moved Permanently',
        headers: { location: { value: location } }
      };
    }

    function handler(event) {
      var request = event.request;
      var uri = request.uri;
      if (uri.startsWith('/git/')) {
        return request;
      }

      // 1. Legacy /docs/* -> /overview/ or /<tool>/
      if (uri === '/docs' || uri === '/docs/' || uri === '/docs/index.html') {
        return redirect('/overview/');
      }
      if (uri.startsWith('/docs/')) {
        var docRest = uri.slice('/docs/'.length);
        if (docRest.endsWith('/index.html')) docRest = docRest.slice(0, -'index.html'.length);
        else if (!docRest.endsWith('/') && !docRest.includes('.')) docRest += '/';
        return redirect('/' + docRest);
      }

      // 2. Legacy /demos/<tool>/series/* -> /<tool>/demos/*
      if (uri.startsWith('/demos/')) {
        var dRest = uri.slice('/demos/'.length);
        var sl = dRest.indexOf('/');
        var tool = sl === -1 ? dRest : dRest.slice(0, sl);
        var tail = sl === -1 ? '/' : dRest.slice(sl);
        if (tail === '/' || tail === '/index.html' || tail === '/series' || tail === '/series/' || tail === '/series/index.html') {
          return redirect('/' + tool + '/demos/');
        }
        if (tail.startsWith('/series/')) {
          var epRest = tail.slice('/series/'.length);
          if (epRest.endsWith('/index.html')) epRest = epRest.slice(0, -'index.html'.length);
          else if (!epRest.endsWith('/') && !epRest.includes('.')) epRest += '/';
          return redirect('/' + tool + '/demos/' + epRest);
        }
        return redirect('/' + tool + tail);
      }

      // 3. /scope/ PWA SPA
      if (uri === '/scope') {
        return redirect('/scope/');
      }
      if (uri.startsWith('/scope/')) {
        if (uri.endsWith('/')) {
          request.uri += 'index.html';
        } else if (!uri.includes('.')) {
          request.uri = '/scope/index.html';
        }
        return request;
      }

      // 4. Canonicalize /index.html and extensionless paths
      if (uri === '/index.html') return redirect('/');
      if (uri.endsWith('/index.html')) return redirect(uri.slice(0, -'index.html'.length));
      if (uri.endsWith('/')) {
        request.uri += 'index.html';
        return request;
      }
      var lastSlash = uri.lastIndexOf('/');
      if (uri.substring(lastSlash + 1).indexOf('.') === -1) {
        return redirect(uri + '/');
      }
      return request;
    }
  EOT
}

# Allow opaque-origin sandbox frames and workers to load public static assets
resource "aws_cloudfront_function" "cors" {
  name    = "${replace(var.domain_name, ".", "-")}-cors"
  runtime = "cloudfront-js-2.0"
  comment = "Allow opaque-origin sandbox frames to load public assets"
  publish = true
  code    = <<-EOT
    function handler(event) {
      var response = event.response;
      response.headers['access-control-allow-origin'] = { value: '*' };
      return response;
    }
  EOT
}

resource "aws_cloudfront_distribution" "website" {
  enabled             = true
  is_ipv6_enabled     = true
  default_root_object = "index.html"
  aliases             = [var.domain_name]
  comment             = "Distribution for ${var.domain_name}"
  price_class         = "PriceClass_100"

  origin {
    domain_name              = aws_s3_bucket.website.bucket_regional_domain_name
    origin_id                = "s3-${aws_s3_bucket.website.id}"
    origin_access_control_id = aws_cloudfront_origin_access_control.website.id
  }

  origin {
    domain_name = replace(replace(aws_lambda_function_url.git_proxy.function_url, "https://", ""), "/", "")
    origin_id   = "git-proxy-lambda"

    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = "https-only"
      origin_ssl_protocols   = ["TLSv1.2"]
      origin_read_timeout    = 60
    }

    custom_header {
      name  = "X-Origin-Verify"
      value = random_password.origin_verify.result
    }
  }

  # Org-scoped Git Smart-HTTP streaming proxy & repository catalog
  ordered_cache_behavior {
    path_pattern             = "/git/*"
    allowed_methods          = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
    cached_methods           = ["GET", "HEAD"]
    target_origin_id         = "git-proxy-lambda"
    viewer_protocol_policy   = "redirect-to-https"
    compress                 = false
    cache_policy_id          = "4135ea2d-6df8-44a3-9df3-4b5a84be39ad" # Managed-CachingDisabled
    origin_request_policy_id = "b689b0a8-53d0-40ab-baf2-68738e2966ac" # Managed-AllViewerExceptHostHeader
  }

  default_cache_behavior {
    allowed_methods        = ["GET", "HEAD", "OPTIONS"]
    cached_methods         = ["GET", "HEAD"]
    target_origin_id       = "s3-${aws_s3_bucket.website.id}"
    viewer_protocol_policy     = "redirect-to-https"
    compress                   = true
    cache_policy_id            = "658327ea-f89d-4fab-a63d-7e88639e58f6" # Managed-CachingOptimized
    response_headers_policy_id = aws_cloudfront_response_headers_policy.security_headers.id

    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.rewrite_index.arn
    }

    function_association {
      event_type   = "viewer-response"
      function_arn = aws_cloudfront_function.cors.arn
    }
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    acm_certificate_arn      = aws_acm_certificate_validation.website.certificate_arn
    ssl_support_method       = "sni-only"
    minimum_protocol_version = "TLSv1.2_2021"
  }
}
