import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const GIT_ROUTE_RE =
  /^\/git\/github\.com\/([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/(info\/refs|git-upload-pack|git-receive-pack)$/;
const MAX_REQUEST_BODY_BYTES = 2 * 1024 * 1024; // 2 MiB negotiation cap
const CATALOG_TTL_MS = 5 * 60 * 1000;

let catalogCache = { expiresAt: 0, ownersKey: "", items: [] };

export function parseConfig(env = process.env) {
  const allowedOwners = (env.ALLOWED_GITHUB_OWNERS || "SimiaCryptus")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const allowedOrigins = (env.ALLOWED_ORIGINS || "https://gitscope.cognotik.com")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return {
    allowedOwners: new Set(allowedOwners),
    allowedOwnerNames: (env.ALLOWED_GITHUB_OWNERS || "SimiaCryptus")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    allowedOrigins: new Set(allowedOrigins),
    allowPush: String(env.ALLOW_GIT_PUSH || "false").toLowerCase() === "true",
    originVerifySecret: env.ORIGIN_VERIFY_SECRET || "",
  };
}

function getHeader(headers, name) {
  if (!headers) return undefined;
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) return v;
  }
  return undefined;
}

export function buildCorsHeaders(origin, config) {
  const headers = {
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers":
      "Content-Type, Git-Protocol, Authorization, Accept",
    "Access-Control-Expose-Headers":
      "Content-Type, Cache-Control, X-Final-Url",
    Vary: "Origin",
  };
  if (origin && config.allowedOrigins.has(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

/**
 * Pure request validator — enforces origin verification, SSRF/traversal checks,
 * SimiaCryptus owner allowlist, and read-only vs push policy.
 */
export function validateProxyRequest(event, config) {
  const method = (
    event.requestContext?.http?.method ||
    event.httpMethod ||
    "GET"
  ).toUpperCase();
  const rawPath = event.rawPath || event.path || "/";
  const rawQuery = event.rawQueryString || "";
  const headers = event.headers || {};
  const origin = getHeader(headers, "origin");

  if (config.originVerifySecret) {
    const provided = getHeader(headers, "x-origin-verify");
    if (provided !== config.originVerifySecret) {
      return { ok: false, status: 403, error: "Forbidden: invalid origin verification." };
    }
  }

  if (origin && !config.allowedOrigins.has(origin)) {
    return { ok: false, status: 403, error: "Forbidden: origin not allowed." };
  }

  if (method === "OPTIONS") {
    return { ok: true, kind: "preflight", origin };
  }

  // Reject encoded traversal / delimiter smuggling before regex matching
  if (
    rawPath.includes("..") ||
    rawPath.includes("\\") ||
    rawPath.includes("@") ||
    /%2e|%2f|%5c|%00/i.test(rawPath)
  ) {
    return { ok: false, status: 400, error: "Bad request: unsafe path." };
  }

  if (rawPath === "/git/catalog" && method === "GET") {
    return { ok: true, kind: "catalog", origin };
  }

  const match = GIT_ROUTE_RE.exec(rawPath);
  if (!match) {
    return {
      ok: false,
      status: 403,
      error: "Forbidden: only GitHub Smart-HTTP paths for allowed owners are proxied.",
    };
  }

  const [, owner, repo, endpoint] = match;
  if (!config.allowedOwners.has(owner.toLowerCase())) {
    return {
      ok: false,
      status: 403,
      error: `Forbidden: repository owner '${owner}' is not allowlisted by this deployment.`,
    };
  }
  if (repo === "." || repo === ".." || repo.includes("..")) {
    return { ok: false, status: 400, error: "Bad request: invalid repository name." };
  }

  const params = new URLSearchParams(rawQuery);
  const authHeader = getHeader(headers, "authorization");

  if (endpoint === "info/refs") {
    if (method !== "GET") {
      return { ok: false, status: 405, error: "Method not allowed for info/refs." };
    }
    const service = params.get("service");
    if (service === "git-upload-pack") {
      return {
        ok: true,
        kind: "git",
        method: "GET",
        origin,
        upstreamUrl: `https://github.com/${owner}/${repo}.git/info/refs?service=git-upload-pack`,
        forwardAuth: Boolean(authHeader && config.allowPush),
      };
    }
    if (service === "git-receive-pack") {
      if (!config.allowPush) {
        return {
          ok: false,
          status: 403,
          error: "Forbidden: git push (git-receive-pack) is disabled on this proxy.",
        };
      }
      if (!authHeader) {
        return {
          ok: false,
          status: 401,
          error: "Authorization header required for git-receive-pack.",
        };
      }
      return {
        ok: true,
        kind: "git",
        method: "GET",
        origin,
        upstreamUrl: `https://github.com/${owner}/${repo}.git/info/refs?service=git-receive-pack`,
        forwardAuth: true,
      };
    }
    return {
      ok: false,
      status: 400,
      error: "Bad request: service must be git-upload-pack.",
    };
  }

  if (endpoint === "git-upload-pack") {
    if (method !== "POST") {
      return { ok: false, status: 405, error: "Method not allowed for git-upload-pack." };
    }
    return {
      ok: true,
      kind: "git",
      method: "POST",
      origin,
      upstreamUrl: `https://github.com/${owner}/${repo}.git/git-upload-pack`,
      forwardAuth: Boolean(authHeader && config.allowPush),
    };
  }

  if (endpoint === "git-receive-pack") {
    if (!config.allowPush) {
      return {
        ok: false,
        status: 403,
        error: "Forbidden: git push (git-receive-pack) is disabled on this proxy.",
      };
    }
    if (method !== "POST") {
      return { ok: false, status: 405, error: "Method not allowed for git-receive-pack." };
    }
    if (!authHeader) {
      return {
        ok: false,
        status: 401,
        error: "Authorization header required for git-receive-pack.",
      };
    }
    return {
      ok: true,
      kind: "git",
      method: "POST",
      origin,
      upstreamUrl: `https://github.com/${owner}/${repo}.git/git-receive-pack`,
      forwardAuth: true,
    };
  }

  return { ok: false, status: 403, error: "Forbidden." };
}

export function decodeRequestBody(event) {
  if (!event.body) return undefined;
  const buf = event.isBase64Encoded
    ? Buffer.from(event.body, "base64")
    : Buffer.from(event.body, "utf8");
  if (buf.byteLength > MAX_REQUEST_BODY_BYTES) {
    const err = new Error("Payload too large.");
    err.status = 413;
    throw err;
  }
  return buf;
}

export function buildUpstreamHeaders(eventHeaders, forwardAuth) {
  const out = {
    "User-Agent": "git/isomorphic-git (gitscope.cognotik.com)",
  };
  const accept = getHeader(eventHeaders, "accept");
  if (accept) out["Accept"] = accept;
  const contentType = getHeader(eventHeaders, "content-type");
  if (contentType) out["Content-Type"] = contentType;
  const gitProtocol = getHeader(eventHeaders, "git-protocol");
  if (gitProtocol) out["Git-Protocol"] = gitProtocol;
  if (forwardAuth) {
    const auth = getHeader(eventHeaders, "authorization");
    if (auth) out["Authorization"] = auth;
  }
  return out;
}

export async function fetchCatalog(config, fetchImpl = fetch) {
  const ownersKey = config.allowedOwnerNames.join(",");
  if (Date.now() < catalogCache.expiresAt && catalogCache.ownersKey === ownersKey) {
    return catalogCache.items;
  }
  const results = [];
  for (const owner of config.allowedOwnerNames) {
    const url = `https://api.github.com/users/${encodeURIComponent(owner)}/repos?per_page=100&sort=updated`;
    const res = await fetchImpl(url, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "gitscope-catalog (gitscope.cognotik.com)",
      },
      redirect: "manual",
    });
    if (!res.ok) continue;
    const repos = await res.json();
    if (!Array.isArray(repos)) continue;
    for (const r of repos) {
      if (r.private) continue;
      results.push({
        name: r.name,
        full_name: r.full_name,
        owner: r.owner?.login || owner,
        description: r.description || "",
        clone_url: r.clone_url,
        html_url: r.html_url,
        default_branch: r.default_branch || "main",
        pushed_at: r.pushed_at || "",
        stargazers_count: r.stargazers_count || 0,
        language: r.language || "",
      });
    }
  }
  results.sort((a, b) => (b.pushed_at || "").localeCompare(a.pushed_at || ""));
  catalogCache = {
    expiresAt: Date.now() + CATALOG_TTL_MS,
    ownersKey,
    items: results,
  };
  return results;
}

export function resetCatalogCache() {
  catalogCache = { expiresAt: 0, ownersKey: "", items: [] };
}

function writeJson(responseStream, statusCode, payload, extraHeaders = {}) {
  const meta = {
    statusCode,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  };
  const out = globalThis.awslambda.HttpResponseStream.from(responseStream, meta);
  out.write(JSON.stringify(payload));
  out.end();
}

export async function handleStreamingRequest(event, responseStream, fetchImpl = fetch) {
  const config = parseConfig(process.env);
  const origin = getHeader(event.headers, "origin");
  const cors = buildCorsHeaders(origin, config);
  const verdict = validateProxyRequest(event, config);

  if (!verdict.ok) {
    writeJson(responseStream, verdict.status, { error: verdict.error }, cors);
    return;
  }

  if (verdict.kind === "preflight") {
    const out = globalThis.awslambda.HttpResponseStream.from(responseStream, {
      statusCode: 204,
      headers: {
        ...cors,
        "Access-Control-Max-Age": "600",
      },
    });
    out.end();
    return;
  }

  if (verdict.kind === "catalog") {
    try {
      const repos = await fetchCatalog(config, fetchImpl);
      writeJson(responseStream, 200, { repos }, {
        ...cors,
        "Cache-Control": "public, max-age=300",
      });
    } catch (err) {
      writeJson(
        responseStream,
        502,
        { error: "Failed to fetch repository catalog." },
        cors,
      );
    }
    return;
  }

  let body;
  try {
    body = verdict.method === "POST" ? decodeRequestBody(event) : undefined;
  } catch (err) {
    writeJson(responseStream, err.status || 400, { error: err.message }, cors);
    return;
  }

  const upstreamHeaders = buildUpstreamHeaders(event.headers, verdict.forwardAuth);

  let upstream;
  try {
    upstream = await fetchImpl(verdict.upstreamUrl, {
      method: verdict.method,
      headers: upstreamHeaders,
      body,
      redirect: "manual",
    });
  } catch (err) {
    writeJson(responseStream, 502, { error: "Upstream Git host unreachable." }, cors);
    return;
  }

  // Never silently follow redirects to non-allowlisted origins
  if (upstream.status >= 300 && upstream.status < 400) {
    writeJson(
      responseStream,
      502,
      { error: "Upstream redirect rejected by proxy policy." },
      cors,
    );
    return;
  }

  const respHeaders = {
    ...cors,
    "Content-Type":
      upstream.headers.get("content-type") || "application/octet-stream",
    "Cache-Control": upstream.headers.get("cache-control") || "no-cache",
    "X-Final-Url": verdict.upstreamUrl,
  };

  const out = globalThis.awslambda.HttpResponseStream.from(responseStream, {
    statusCode: upstream.status,
    headers: respHeaders,
  });

  if (upstream.body) {
    await pipeline(Readable.fromWeb(upstream.body), out);
  } else {
    out.end();
  }
}

export const handler =
  typeof globalThis.awslambda !== "undefined" &&
  typeof globalThis.awslambda.streamifyResponse === "function"
    ? globalThis.awslambda.streamifyResponse(async (event, responseStream) => {
        await handleStreamingRequest(event, responseStream);
      })
    : handleStreamingRequest;
