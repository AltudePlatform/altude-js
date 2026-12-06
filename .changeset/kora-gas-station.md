---
"@altude/gasstation": minor
---

Add the server-side `AltudeKoraClient` for Devnet fee sponsorship through
`POST /api/kora`. It forwards Lazorkit JSON-RPC requests without retries or
redirects and preserves the HTTP response for the caller.
