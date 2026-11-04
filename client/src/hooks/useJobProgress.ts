import { useEffect, useState } from 'react';
import type { JobState } from '@muaeen/shared';
import { followJob } from '../lib/jobStream';

/**
 * Live state of one background job (FR-58). Calls onFinished once when the job
 * completes or fails, e.g. to reload the list it belongs to.
 */
export function useJobProgress(jobId: string | null | undefined, onFinished?: (status: string) => void): JobState | null {
  const [state, setState] = useState<JobState | null>(null);

  useEffect(() => {
    if (!jobId) return;
    return followJob(jobId, setState, (status) => onFinished?.(status));
    // onFinished is intentionally not a dependency: a new callback must not reopen the stream.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobId]);

  // A state left over from a previous job id is never shown.
  return state && state.id === jobId ? state : null;
}
