# Agent prompts (NFR-33)

Prompts are versioned templates, kept separate from the code:

```
server/prompts/<agent>/v1.md
server/prompts/<agent>/v2.md
```

A new version is a new file; old versions are never edited, so any stored result can be traced to the exact prompt that produced it.
