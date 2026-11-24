/**
 * Enumerations of the class diagrams (UML Class Diagrams 1–3). Their values are the
 * strings stored in the database and sent over the API, so they can be used wherever
 * the shared string-union types are expected.
 */
export enum FileType {
  pdf = 'pdf',
  pptx = 'pptx',
  docx = 'docx',
  image = 'image',
}

export enum Depth {
  quickReview = 'quick_review',
  standard = 'standard',
  deep = 'deep',
}

export enum Language {
  arabic = 'ar',
  english = 'en',
}

export enum JobStatus {
  queued = 'queued',
  running = 'running',
  completed = 'completed',
  failed = 'failed',
}

export enum WorkspaceStatus {
  draft = 'draft',
  processing = 'processing',
  ready = 'ready',
  failed = 'failed',
}

export enum RecordingMode {
  live = 'live',
  uploaded = 'uploaded',
}

export enum ResourceKind {
  video = 'video',
  article = 'article',
}

export enum Priority {
  normal = 'normal',
  high = 'high',
  excluded = 'excluded',
}

export enum QuestionKind {
  mcq = 'mcq',
  shortAnswer = 'short_answer',
  flashcard = 'flashcard',
}

export enum AgentMode {
  batch = 'batch',
  onDemand = 'onDemand',
}
