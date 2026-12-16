---
"@altude/gasstation": patch
---

Avoid requesting sponsored token-account creation when the recipient already has an associated token account. Transfers to recipients without an account still include idempotent account creation.
