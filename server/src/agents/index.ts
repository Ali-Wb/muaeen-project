// Agents layer (Arch §5.3, UML Figure 6): the ten agents behind one `Agent`
// interface and the abstract `BaseAgent`, which always passes output through the
// ContentIntegrityGuard (NFR-31). Prompts are versioned templates in
// server/prompts/<agent>/vN.md (NFR-33); the model per agent comes from config (NFR-32).
export {};
