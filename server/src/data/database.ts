import type { Pool } from 'pg';
import type { BilingualText, ChatEnd, ChatMessage, Citation } from '@muaeen/shared';
import type { QuranVerse } from '../guard/quran/quranRepository';
import type { RetrievedChunk } from '../services/retrieval/retrievalService';

const CHUNK_ROW = `c.id, c.content, c.document_id as "documentId", c.recording_id as "recordingId", c.topic_id as "topicId", c.location,
             coalesce(d.file_name, r.file_name) as "fileName"`;

/** One tutor exchange as it is kept (FR-70). */
export interface ChatExchange {
  userId: string;
  workspaceId: string;
  topicId: string | null;
  question: string;
  answer: BilingualText;
  kind: ChatMessage['kind'];
  citations: Citation[];
}

/**
 * "db : Database" of the Ask-the-tutor sequence diagram (UML Figure 3): the three
 * queries that diagram names. Every one is filtered by the signed-in student (FR-5).
 */
export class Database {
  constructor(private readonly pool: Pool) {}

  /** 7: similaritySearch(vector, workspaceId) — the student's chunks most like the vector (match_chunks over pgvector). */
  async similaritySearch(vector: number[], workspaceId: string, userId: string, limit: number, topicId: string | null): Promise<RetrievedChunk[]> {
    const r = await this.pool.query<RetrievedChunk>(
      `select ${CHUNK_ROW}, m.similarity
         from public.match_chunks($1, $2, $3::extensions.vector, $4, $5) m
         join public.chunks c on c.id = m.id
         left join public.documents d on d.id = c.document_id
         left join public.recordings r on r.id = c.recording_id
        where c.user_id = $2
        order by m.similarity desc`,
      [workspaceId, userId, `[${vector.join(',')}]`, limit, topicId],
    );
    return r.rows;
  }

  /** 14: getVerse(surah, verse) — the verified Quran text (NFR-9). */
  async getVerse(surah: number, verse: number): Promise<QuranVerse | null> {
    const r = await this.pool.query<QuranVerse>('select surah, ayah, text_uthmani as "textUthmani" from public.quran_verses where surah = $1 and ayah = $2', [surah, verse]);
    return r.rows[0] ?? null;
  }

  /** 17: save(chatMessage) — the question and the reply, in one transaction (FR-70). */
  async save(chatMessage: ChatExchange): Promise<ChatEnd> {
    const { userId, workspaceId, topicId, question, answer, kind, citations } = chatMessage;
    const client = await this.pool.connect();
    try {
      await client.query('begin');
      const q = await client.query<ChatMessage>(
        `insert into public.chat_messages (user_id, workspace_id, role, content, scope_topic_id) values ($1, $2, 'student', $3, $4)
         returning id, role, content ->> 'question' as question, citations, scope_topic_id as "scopeTopicId", created_at as "createdAt"`,
        [userId, workspaceId, JSON.stringify({ question }), topicId],
      );
      const a = await client.query<ChatMessage>(
        `insert into public.chat_messages (user_id, workspace_id, role, content, citations, scope_topic_id, created_at) values ($1, $2, 'tutor', $3, $4, $5, now() + interval '1 millisecond')
         returning id, role, content -> 'answer' as answer, content ->> 'kind' as kind, citations, scope_topic_id as "scopeTopicId", created_at as "createdAt"`,
        [userId, workspaceId, JSON.stringify({ answer, kind }), JSON.stringify(citations), topicId],
      );
      await client.query('commit');
      return { question: q.rows[0]!, reply: a.rows[0]! };
    } catch (err) {
      await client.query('rollback');
      throw err;
    } finally {
      client.release();
    }
  }
}
