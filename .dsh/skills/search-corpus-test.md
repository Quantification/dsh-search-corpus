---
name: search-corpus-test
description: Tests the search_corpus() agent-facing tool with a stub query to verify tool presence and responsiveness. The tool will return stub nonsense, which is expected behavior.
disable-model-invocation: true
user-invocable: true
---

# Test search_corpus Tool

Call `search_corpus` tool with query "test query". Verify that the tool responds without error. The response content is stub/nonsense — this is normal and confirms the tool is wired correctly.

Expected: tool call succeeds, response contains `hits` array (may be empty/placeholder). No content validation needed.