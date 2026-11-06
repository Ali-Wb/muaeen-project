import type {
  ApiErrorBody,
  ApiErrorCode,
  CreateWorkspaceRequest,
  DocumentItem,
  HealthResponse,
  JobState,
  Limits,
  Profile,
  RecordingItem,
  SignedFileLink,
  StudyConfig,
  UpdateProfileRequest,
  UpdateWorkspaceRequest,
  UploadResponse,
  WorkspaceSummary,
  PlanSummary,
  StudyEnvironment,
  TopicDetail,
  GlossaryEntry,
  AddTermRequest,
  ChatMessage,
  PassageExplanation,
  WritingAttempt,
  WritingQuestionDetail,
  WritingQuestionSummary,
  RecordingTranscript,
  TopicPriority,
  TopicPractice,
  QuizDetail,
  QuizAnswer,
  QuizAttemptResult,
  TranscriptSegmentItem,
  JobAccepted,
  SubmitQuizAttempt,
} from '@muaeen/shared';
import { supabase } from '../lib/supabase';

/**
 * REST client. Every request carries the student's Supabase access token
 * (Arch §8). The API is called on the page's own address: in development the
 * Vite server proxies /api to the API process, and in production the API
 * serves this app itself (Arch §11). VITE_API_URL is only for an API hosted on
 * another address and is empty by default.
 */
export const API_BASE = `${import.meta.env.DEV ? '' : (import.meta.env.VITE_API_URL || '').replace(/\/$/, '')}/api`;

export type ClientErrorCode = ApiErrorCode | 'network' | string;

export class ApiError extends Error {
  constructor(
    public readonly code: ClientErrorCode,
    public readonly status: number,
    message: string,
    public readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export async function authHeaders(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  const headers: Record<string, string> = {
    Accept: 'application/json',
    // FR-51: "today" for the exam-date check is the student's own day.
    'X-Time-Zone': Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
  if (data.session) headers.Authorization = `Bearer ${data.session.access_token}`;
  return headers;
}

async function toError(res: Response): Promise<ApiError> {
  if (res.status === 401) await supabase.auth.signOut({ scope: 'local' }); // FR-3: the session has ended
  const body = (await res.json().catch(() => null)) as (ApiErrorBody & { error: { limitMb?: number } }) | null;
  const code = body?.error.code ?? (res.status >= 500 ? 'internal' : 'bad_request');
  return new ApiError(code, res.status, body?.error.message ?? res.statusText, { limitMb: body?.error.limitMb });
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers = await authHeaders();
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch (err) {
    throw new ApiError('network', 0, err instanceof Error ? err.message : 'Network error');
  }
  if (!res.ok) throw await toError(res);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/**
 * Uploads one file with progress (fetch cannot report upload progress, so
 * this uses XMLHttpRequest). Resolves with the stored item or rejects with an
 * ApiError carrying the reason (FR-13).
 */
export async function uploadFile(
  workspaceId: string,
  kind: 'documents' | 'recordings',
  file: File,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<UploadResponse> {
  const headers = await authHeaders();
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${API_BASE}/workspaces/${workspaceId}/${kind}`);
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total);
    };
    xhr.onload = () => {
      let body: unknown = null;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        // not JSON
      }
      if (xhr.status >= 200 && xhr.status < 300) return resolve(body as UploadResponse);
      const err = (body as { error?: { code?: string; message?: string; limitMb?: number } } | null)?.error;
      if (xhr.status === 401) void supabase.auth.signOut({ scope: 'local' });
      reject(new ApiError(err?.code ?? (xhr.status >= 500 ? 'internal' : 'bad_request'), xhr.status, err?.message ?? xhr.statusText, { limitMb: err?.limitMb }));
    };
    xhr.onerror = () => reject(new ApiError('network', 0, 'Network error'));
    xhr.onabort = () => reject(new ApiError('aborted', 0, 'Cancelled'));
    signal?.addEventListener('abort', () => xhr.abort());
    const form = new FormData();
    form.append('file', file, file.name);
    xhr.send(form);
  });
}

/** FR-78: the plan as a file. The name comes from the server's Content-Disposition. */
export async function downloadExport(workspaceId: string, format: 'pdf' | 'ics', lang: 'ar' | 'en'): Promise<{ blob: Blob; fileName: string }> {
  const headers = await authHeaders();
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/workspaces/${workspaceId}/export?format=${format}&lang=${lang}`, { headers });
  } catch (err) {
    throw new ApiError('network', 0, err instanceof Error ? err.message : 'Network error');
  }
  if (!res.ok) throw await toError(res);
  const cd = res.headers.get('content-disposition') ?? '';
  const star = /filename\*=UTF-8''([^;]+)/iu.exec(cd);
  const plain = /filename="([^"]+)"/iu.exec(cd);
  const fileName = star ? decodeURIComponent(star[1]!) : (plain?.[1] ?? `study-plan.${format}`);
  return { blob: await res.blob(), fileName };
}

export const api = {
  health: () => request<HealthResponse>('GET', '/health'),
  me: () => request<Profile>('GET', '/me'),
  updateMe: (body: UpdateProfileRequest) => request<Profile>('PATCH', '/me', body),
  /** FR-6: deletes the account and everything in it; `email` confirms it. */
  deleteAccount: (email: string) => request<void>('DELETE', '/me', { email }),
  limits: () => request<Limits>('GET', '/limits'),

  workspaces: () => request<WorkspaceSummary[]>('GET', '/workspaces'),
  workspace: (id: string) => request<WorkspaceSummary>('GET', `/workspaces/${id}`),
  createWorkspace: (body: CreateWorkspaceRequest) => request<WorkspaceSummary>('POST', '/workspaces', body),
  updateWorkspace: (id: string, body: UpdateWorkspaceRequest) => request<WorkspaceSummary>('PATCH', `/workspaces/${id}`, body),
  deleteWorkspace: (id: string) => request<void>('DELETE', `/workspaces/${id}`),
  studyConfig: (id: string) => request<StudyConfig>('GET', `/workspaces/${id}/config`),
  saveStudyConfig: (id: string, body: StudyConfig) => request<StudyConfig>('PUT', `/workspaces/${id}/config`, body),

  documents: (id: string) => request<DocumentItem[]>('GET', `/workspaces/${id}/documents`),
  recordings: (id: string) => request<RecordingItem[]>('GET', `/workspaces/${id}/recordings`),
  practice: (topicId: string) => request<TopicPractice>('GET', `/topics/${topicId}/practice`),
  quiz: (quizId: string) => request<QuizDetail>('GET', `/quizzes/${quizId}`),
  submitQuiz: (quizId: string, answers: QuizAnswer[]) => request<QuizAttemptResult>('POST', `/quizzes/${quizId}/attempts`, { answers } satisfies SubmitQuizAttempt),
  transcript: (recordingId: string) => request<RecordingTranscript>('GET', `/recordings/${recordingId}/transcript`),
  correctSegment: (recordingId: string, segmentId: string, text: string) =>
    request<TranscriptSegmentItem>('PATCH', `/recordings/${recordingId}/segments/${segmentId}`, { text }),
  fileLink: (id: string, kind: 'documents' | 'recordings', itemId: string) => request<SignedFileLink>('GET', `/workspaces/${id}/${kind}/${itemId}/file`),
  removeFile: (id: string, kind: 'documents' | 'recordings', itemId: string) => request<void>('DELETE', `/workspaces/${id}/${kind}/${itemId}`),

  workspaceJobs: (id: string) => request<JobState[]>('GET', `/workspaces/${id}/jobs`),
  job: (jobId: string) => request<JobState>('GET', `/jobs/${jobId}`),
  /** FR-57: "Build study environment". */
  processWorkspace: (id: string) => request<JobAccepted>('POST', `/workspaces/${id}/process`),
  /** FR-62: retry one failed agent; the id is the agent's job. */
  /** FR-56, FR-76: regenerate only the study plan. */
  regeneratePlan: (id: string) => request<JobAccepted>('POST', `/workspaces/${id}/plan`),
  /** The current plan's summary and fit check (FR-77); null before the first plan. */
  plan: (id: string) => request<PlanSummary | null>('GET', `/workspaces/${id}/plan`),
  /** The study environment: topic tree, glossary, progress (Arch §4.2). */
  study: (id: string) => request<StudyEnvironment>('GET', `/workspaces/${id}/study`),
  topic: (topicId: string) => request<TopicDetail>('GET', `/topics/${topicId}`),
  /** FR-74: mark a topic studied or undo it. */
  setTopicCompleted: (topicId: string, completed: boolean) => request<{ completed: boolean }>('PATCH', `/topics/${topicId}`, { completed }),
  setTopicPriority: (topicId: string, priority: TopicPriority) => request<{ priority: TopicPriority }>('PATCH', `/topics/${topicId}`, { priority }),
  setSessionCompleted: (sessionId: string, completed: boolean) => request<{ completed: boolean }>('PATCH', `/sessions/${sessionId}`, { completed }),
  /** FR-37, G8. */
  addTerm: (id: string, body: AddTermRequest) => request<GlossaryEntry>('POST', `/workspaces/${id}/glossary`, body),
  /** FR-27: explanations already made for a topic's passages. */
  explanations: (topicId: string) => request<PassageExplanation[]>('GET', `/topics/${topicId}/explanations`),
  /** FR-70: the course's conversation with the tutor. */
  chatHistory: (id: string) => request<ChatMessage[]>('GET', `/workspaces/${id}/chat`),
  /** FR-38..FR-44: writing practice. */
  writingQuestions: (topicId: string) => request<WritingQuestionSummary[]>('GET', `/topics/${topicId}/writing`),
  writingQuestion: (questionId: string) => request<WritingQuestionDetail>('GET', `/writing/${questionId}`),
  submitWriting: (questionId: string, answer: string) => request<WritingAttempt>('POST', `/writing/${questionId}/attempts`, { answer }),
  retryAgent: (agentJobId: string) => request<{ jobId: string }>('POST', `/jobs/${agentJobId}/retry`),
};
