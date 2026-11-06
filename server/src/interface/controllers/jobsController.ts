import { Router } from 'express';
import type { JobState } from '@muaeen/shared';
import type { JobStore } from '../../jobs/jobStore';
import { currentUser } from '../middleware/auth';
import { notFound, uuidParam } from '../http/validation';
import { openEventStream } from '../streaming/gateway';
import { wrap } from '../http/wrap';

const POLL_MS = 1000;
const MAX_STREAM_MS = 15 * 60_000; // the client reconnects after this

/**
 * /api/jobs/:id and /api/jobs/:id/stream (Arch §8; FR-58, NFR-8). The stream
 * reads the job's state from the database, so it always starts with the
 * current state and works after the student closes the tab and comes back, on
 * any API instance (NFR-34).
 */
export function jobRoutes(jobs: JobStore): Router {
  const r = Router();

  r.get('/:id', wrap(async (req, res) => {
    const id = uuidParam.safeParse(req.params.id);
    const job = id.success ? await jobs.getForUser(currentUser(res).id, id.data) : null;
    if (!job) return notFound(res, 'Job not found');
    res.json(job);
  }));

  r.get('/:id/stream', wrap(async (req, res) => {
    const id = uuidParam.safeParse(req.params.id);
    const userId = currentUser(res).id;
    const first = id.success ? await jobs.getForUser(userId, id.data) : null;
    if (!first) return notFound(res, 'Job not found');

    const send = openEventStream(res);
    let last = '';
    let closed = false;
    const emit = (job: JobState) => {
      const key = `${job.status}|${String(job.updatedAt)}|${JSON.stringify(job.steps)}|${JSON.stringify(job.agents ?? null)}`;
      if (key !== last) {
        last = key;
        send('state', job);
      }
      if (job.status === 'completed' || job.status === 'failed') {
        send('end', { status: job.status });
        stop();
      }
    };
    const timer = setInterval(() => {
      void jobs
        .getForUser(userId, first.id)
        .then((job) => {
          if (closed) return;
          if (!job) {
            send('end', { status: 'deleted' });
            stop();
            return;
          }
          emit(job);
        })
        .catch((err: unknown) => console.error('[api] job progress poll failed (retried on the next tick):', err instanceof Error ? err.message : err));
    }, POLL_MS);
    const deadline = setTimeout(() => stop(), MAX_STREAM_MS);
    function stop() {
      if (closed) return;
      closed = true;
      clearInterval(timer);
      clearTimeout(deadline);
      res.end();
    }
    res.on('close', stop);
    emit(first);
  }));

  return r;
}

/** /api/workspaces/:id/jobs — recent background jobs of a workspace (FR-58). */
export function workspaceJobsRoute(jobs: JobStore, ownsWorkspace: (userId: string, id: string) => Promise<boolean>): Router {
  const r = Router({ mergeParams: true });
  r.get('/jobs', wrap(async (req, res) => {
    const id = uuidParam.safeParse(req.params.id);
    const userId = currentUser(res).id;
    if (!id.success || !(await ownsWorkspace(userId, id.data))) return notFound(res, 'Workspace not found');
    res.json(await jobs.listForWorkspace(userId, id.data));
  }));
  return r;
}
