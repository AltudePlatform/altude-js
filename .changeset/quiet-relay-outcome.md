---
"@altude/core": patch
"@altude/gasstation": patch
---

Classify only API-proven pre-processing rejections as `RELAY_ERROR`; ambiguous
relay outcomes remain `RELAY_SUBMISSION_UNCERTAIN`. Neither outcome triggers
automatic resubmission.
