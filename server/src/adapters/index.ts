// Adapters layer (Arch §5.1, §7): one module per outside resource — database,
// file storage, LLM (OpenRouter), speech-to-text (Deepgram), YouTube, Tavily.
// Each hides the provider's API behind a fixed interface and reads its provider
// and model from config (NFR-27, NFR-32).
export {};
