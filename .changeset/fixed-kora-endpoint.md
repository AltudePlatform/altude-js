---
"@altude/gasstation": major
---

Remove `baseUrl` from `AltudeKoraClientOptions`. The client always sends Kora requests to `https://api.altude.so/api/kora`. If you passed `baseUrl`, remove it when constructing the client.
