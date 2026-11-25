---
name: search-corpus-test
description: Tests the search_corpus() agent-facing tool with a stub query to verify tool presence and responsiveness. The tool will return stub nonsense, which is expected behavior.
---

# Search Corpus Tool Test Skill

Call `search_corpus` with query `"test query"`. Verify the tool responds without error. The response content is stub/nonsense — this is normal and confirms the tool is wired correctly.

Expected: tool call succeeds, response contains `hits` array (may be empty/placeholder). No content validation needed.