# Cloudflare Edge Security & Cache Configuration — Movie Stream

Apply these rules in your Cloudflare Zone Dashboard (or via Cloudflare Terraform / Rulesets API) to pair edge protection with the application's origin-level security controls.

---

## 1. SSL / TLS & Transport Security

Navigate to **SSL/TLS -> Overview** and **SSL/TLS -> Edge Certificates**:

| Setting | Recommended Value |
|---|---|
| SSL/TLS Encryption Mode | **Full (Strict)** (requires valid origin TLS certificate) |
| Always Use HTTPS | **ON** |
| Automatic HTTPS Rewrites | **ON** |
| Minimum TLS Version | **TLS 1.2** (prefer TLS 1.3 enabled) |
| Opportunistic Encryption | **ON** |
| HTTP Strict Transport Security (HSTS) | **Enabled** — `max-age=31536000` (12 months), `includeSubDomains=true`, `preload=true`, `nosniff=true` |

---

## 2. WAF Managed Rules & Bot Fight Mode

Navigate to **Security -> WAF -> Managed rules** and **Security -> Bots**:

1. **Cloudflare Managed Ruleset**: **Enabled** (Default action: Block / Managed Challenge as configured).
2. **Cloudflare OWASP Core Ruleset**: **Enabled** — Paranoia Level **PL1** (or PL2 after verifying no false positives on movie descriptions/search), Score Threshold **40** (Medium).
   - Add a **WAF Skip Exception** ONLY if needed for `/api/public/marzpay/webhook` JSON payload inspection, while still keeping IP/rate-limit and HMAC signature checks enforced at the origin.
3. **Bot Fight Mode** (Free) or **Super Bot Fight Mode** (Pro/Business):
   - Enable **Bot Fight Mode** / set Definitely Automated to **Managed Challenge**.
   - **Important**: Add a WAF skip/allow rule for legitimate Android mobile app API traffic (`http.request.uri.path starts_with "/api/mobile/"`) and verified MarzPay webhook callbacks (`http.request.uri.path eq "/api/public/marzpay/webhook"`) so mobile clients and payment webhooks are never blocked by JS challenges.
4. **Custom WAF Rule — Block Suspicious Admin Access & Common Probes**:
   - Expression:
     ```
     (http.request.uri.path contains "/.env" or http.request.uri.path contains "/.git" or http.request.uri.path contains "/wp-admin" or http.request.uri.path contains "/phpmyadmin")
     ```
   - Action: **Block**

---

## 3. Edge Rate Limiting Rules

Navigate to **Security -> WAF -> Rate limiting rules**. These complement the application's distributed Upstash Redis rate limiter:

### Rule 1: Authentication Brute-Force & Credential Stuffing Protection
- **Expression**:
  ```
  (http.request.method eq "POST" and http.request.uri.path eq "/api/mobile/auth")
  or (http.request.uri.path in {"/auth" "/forgot-password" "/reset-password"} and http.request.method eq "POST")
  ```
- **Characteristics**: IP (`ip.src`)
- **Threshold**: **20 requests per 1 minute** (mitigation timeout: **5 minutes**)
- **Action**: **Block** (HTTP 429 with `Retry-After`)

### Rule 2: Payment, Promo & Withdrawal Abuse Protection
- **Expression**:
  ```
  http.request.method eq "POST" and (
    http.request.uri.path eq "/api/mobile/payments"
    or http.request.uri.path eq "/api/mobile/referrals"
    or http.request.uri.path eq "/api/mobile/account"
  )
  ```
- **Characteristics**: IP (`ip.src`)
- **Threshold**: **30 requests per 1 minute** (mitigation timeout: **5 minutes**)
- **Action**: **Block** (HTTP 429)

### Rule 3: Catalog Search Scraping Protection (Non-Disruptive)
- **Expression**:
  ```
  http.request.uri.path eq "/api/mobile/catalog" and http.request.uri.query contains "q="
  ```
- **Characteristics**: IP (`ip.src`)
- **Threshold**: **90 requests per 1 minute** (mitigation timeout: **1 minute**)
- **Action**: **Block** (HTTP 429)

### Rule 4: General API Flood Guard (Explicitly Excludes Video Playback & Downloads)
- **Expression**:
  ```
  http.request.uri.path starts_with "/api/"
  and not http.request.uri.path starts_with "/api/munowatch/play"
  and not http.request.uri.path starts_with "/api/yocinema/play"
  and not http.request.uri.path starts_with "/api/yocinema/image"
  and not http.request.uri.path starts_with "/api/download"
  and not http.request.uri.path starts_with "/api/yocinema/download"
  and not http.request.uri.path starts_with "/api/app/download"
  and not http.request.uri.path starts_with "/api/mobile/stream"
  and not http.request.uri.path starts_with "/api/mobile/preview-heartbeat"
  and not http.request.uri.path starts_with "/api/preview/beat"
  and not http.request.uri.path eq "/api/public/marzpay/webhook"
  ```
- **Characteristics**: IP (`ip.src`)
- **Threshold**: **300 requests per 1 minute** (mitigation timeout: **1 minute**)
- **Action**: **Block** (HTTP 429)

> **Video Playback Guarantee**: Range requests on `/api/munowatch/play`, `/api/yocinema/play`, `/api/download`, `/api/yocinema/download`, and preview heartbeats are explicitly excluded from edge rate limits so legitimate video playback and scrubbing are never interrupted.

---

## 4. Security Response Headers (Transform Rules -> Modify Response Header)

The origin server already sets these headers on every response via `src/lib/http-security.server.ts`. Configure a Cloudflare **Response Header Transform Rule** as defense-in-depth (use **Set static** only where not already set, or enforce globally):

| Header | Value |
|---|---|
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains; preload` |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=(), interest-cohort=()` |
| `X-Frame-Options` | `DENY` on `/api/*` and `/_serverFn*`; `SAMEORIGIN` on web HTML pages |

Remove server version disclosure headers if any proxy adds them (`X-Powered-By`, `Server`).

---

## 5. Cache Rules — Strict Bypass for Auth, Payment, Admin & Private APIs

Navigate to **Caching -> Cache Rules** and create rules in this exact priority order:

### Cache Rule 1 (Priority 1 — CRITICAL): Bypass Cache for All Private, Auth, Payment, Admin & Stream Routes
- **Expression**:
  ```
  http.request.uri.path starts_with "/auth"
  or http.request.uri.path starts_with "/forgot-password"
  or http.request.uri.path starts_with "/reset-password"
  or http.request.uri.path starts_with "/account"
  or http.request.uri.path starts_with "/admin"
  or http.request.uri.path starts_with "/checkout"
  or http.request.uri.path starts_with "/watch"
  or http.request.uri.path starts_with "/_serverFn"
  or http.request.uri.path starts_with "/api/mobile/auth"
  or http.request.uri.path starts_with "/api/mobile/account"
  or http.request.uri.path starts_with "/api/mobile/payments"
  or http.request.uri.path starts_with "/api/mobile/devices"
  or http.request.uri.path starts_with "/api/mobile/referrals"
  or http.request.uri.path starts_with "/api/mobile/stream"
  or http.request.uri.path starts_with "/api/mobile/download"
  or http.request.uri.path starts_with "/api/mobile/preview-heartbeat"
  or http.request.uri.path starts_with "/api/mobile/health"
  or http.request.uri.path starts_with "/api/public/marzpay/"
  or http.request.uri.path starts_with "/api/preview/"
  or http.request.uri.path starts_with "/api/download"
  or http.request.uri.path starts_with "/api/yocinema/play"
  or http.request.uri.path starts_with "/api/yocinema/download"
  or http.request.uri.path starts_with "/api/munowatch/play"
  or http.request.uri.path starts_with "/api/app/download"
  or http.request.uri.path starts_with "/api/cron/"
  or http.request.uri.path starts_with "/api/local-db"
  or len(http.request.headers["authorization"]) > 0
  or http.cookie contains "sb-"
  ```
- **Cache eligibility**: **Bypass cache**

### Cache Rule 2 (Priority 2): Cache Immutable Static Assets
- **Expression**:
  ```
  http.request.uri.path starts_with "/assets/"
  ```
- **Cache eligibility**: **Eligible for cache**
- **Edge TTL**: Respect origin (`max-age=31536000, immutable`)

### Cache Rule 3 (Priority 3): Short SWR Edge Cache for Public Unauthenticated Catalog API
- **Expression**:
  ```
  http.request.method eq "GET"
  and http.request.uri.path eq "/api/mobile/catalog"
  and len(http.request.headers["authorization"]) eq 0
  ```
- **Cache eligibility**: **Eligible for cache**
- **Edge TTL**: Respect origin (`CDN-Cache-Control` / `Cache-Control`)

---

## 6. Ready-to-Import Cloudflare Ruleset API Snippet (Cache Bypass)

```json
{
  "name": "MovieStream Cache Bypass for Private Routes",
  "kind": "zone",
  "phase": "http_request_cache_settings",
  "rules": [
    {
      "description": "Bypass cache on auth, payment, admin, serverFn, playback, and authenticated requests",
      "expression": "(http.request.uri.path starts_with \"/auth\" or http.request.uri.path starts_with \"/forgot-password\" or http.request.uri.path starts_with \"/reset-password\" or http.request.uri.path starts_with \"/account\" or http.request.uri.path starts_with \"/admin\" or http.request.uri.path starts_with \"/checkout\" or http.request.uri.path starts_with \"/watch\" or http.request.uri.path starts_with \"/_serverFn\" or http.request.uri.path starts_with \"/api/mobile/auth\" or http.request.uri.path starts_with \"/api/mobile/account\" or http.request.uri.path starts_with \"/api/mobile/payments\" or http.request.uri.path starts_with \"/api/mobile/devices\" or http.request.uri.path starts_with \"/api/mobile/referrals\" or http.request.uri.path starts_with \"/api/mobile/stream\" or http.request.uri.path starts_with \"/api/mobile/download\" or http.request.uri.path starts_with \"/api/mobile/preview-heartbeat\" or http.request.uri.path starts_with \"/api/public/marzpay/\" or http.request.uri.path starts_with \"/api/preview/\" or http.request.uri.path starts_with \"/api/download\" or http.request.uri.path starts_with \"/api/yocinema/play\" or http.request.uri.path starts_with \"/api/yocinema/download\" or http.request.uri.path starts_with \"/api/munowatch/play\" or http.request.uri.path starts_with \"/api/app/download\" or http.request.uri.path starts_with \"/api/cron/\" or len(http.request.headers[\"authorization\"]) > 0)",
      "action": "set_cache_settings",
      "action_parameters": {
        "cache": false
      },
      "enabled": true
    }
  ]
}
```
