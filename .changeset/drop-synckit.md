---
'inferql': patch
---

Drop the `synckit` dependency: the oxlint rule's bridge to its worker thread is now built in, with the same behavior, and the plugin loads faster.
