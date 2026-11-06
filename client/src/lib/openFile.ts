import { api } from '../services/apiClient';

/**
 * Opens an original file in a new tab through its time-limited link (FR-19,
 * NFR-16). The tab is opened during the click, as pop-up blockers require,
 * and pointed at the link once it arrives; it cannot reach back to this page.
 * Throws (after closing the empty tab) when the link cannot be had.
 */
export async function openOriginal(workspaceId: string, kind: 'documents' | 'recordings', id: string): Promise<void> {
  const tab = window.open('', '_blank');
  try {
    const link = await api.fileLink(workspaceId, kind, id);
    if (tab) {
      tab.opener = null;
      tab.location.href = link.url;
    } else window.location.href = link.url;
  } catch (err) {
    tab?.close();
    throw err;
  }
}
