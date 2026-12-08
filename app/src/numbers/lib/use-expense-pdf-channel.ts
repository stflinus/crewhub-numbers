import { useCallback, useEffect, useMemo, useRef } from 'react';
import { reimbursementViewerHtml, type ReimbursementViewerOptions, type ViewerCommand } from './reimbursement-viewer';

export interface ExpensePdfHandle {
  readFields(): Promise<Record<string, string | boolean>>;
}

interface Waiter {
  resolve: (fields: Record<string, string | boolean>) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x2000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

function parseViewerMessage(data: unknown): {
  type: string;
  message?: string;
  requestId?: string;
  fields?: Record<string, string | boolean>;
  items?: string[];
  occupied?: boolean[];
} | null {
  try {
    const value = typeof data === 'string' ? JSON.parse(data) as unknown : data;
    if (!value || typeof value !== 'object') return null;
    const row = value as Record<string, unknown>;
    if (typeof row.type !== 'string') return null;
    return {
      type: row.type,
      message: typeof row.message === 'string' ? row.message : undefined,
      requestId: typeof row.requestId === 'string' ? row.requestId : undefined,
      fields: row.fields && typeof row.fields === 'object' && !Array.isArray(row.fields)
        ? row.fields as Record<string, string | boolean>
        : undefined,
      items: Array.isArray(row.items) && row.items.every((item) => typeof item === 'string')
        ? row.items as string[]
        : undefined,
      occupied: Array.isArray(row.occupied) && row.occupied.every((item) => typeof item === 'boolean')
        ? row.occupied as boolean[]
        : undefined,
    };
  } catch {
    return null;
  }
}

export function useExpensePdfChannel(
  bytes: Uint8Array,
  newId: () => string,
  onError?: (message: string) => void,
  onItems?: (items: string[], occupied?: boolean[]) => void,
  bounds?: { weekStart: string; weekEnd: string } | null,
  viewer?: ReimbursementViewerOptions | null,
) {
  const html = useMemo(() => viewer === null ? '' : reimbursementViewerHtml(viewer), [viewer]);
  const postRef = useRef<(message: ViewerCommand) => void>(() => {});
  const readyRef = useRef(false);
  const loadedRef = useRef(false);
  const bytesRef = useRef(bytes);
  const boundsRef = useRef(bounds);
  const queued = useRef<string[]>([]);
  const waiters = useRef(new Map<string, Waiter>());

  const post = useCallback((message: ViewerCommand) => {
    postRef.current(message);
  }, []);

  const sendLoad = useCallback(() => {
    if (!readyRef.current) return;
    loadedRef.current = false;
    post({
      type: 'load',
      pdfBase64: bytesToBase64(bytesRef.current),
      weekStart: boundsRef.current?.weekStart ?? '',
      weekEnd: boundsRef.current?.weekEnd ?? '',
    });
  }, [post]);

  useEffect(() => {
    boundsRef.current = bounds;
  }, [bounds]);

  useEffect(() => {
    bytesRef.current = bytes;
    sendLoad();
  }, [bytes, sendLoad]);

  const onMessage = useCallback((data: unknown) => {
    const message = parseViewerMessage(data);
    if (!message) return;
    if (message.type === 'ready') {
      readyRef.current = true;
      sendLoad();
    }
    if (message.type === 'loaded') {
      loadedRef.current = true;
      for (const requestId of queued.current) post({ type: 'read', requestId });
      queued.current = [];
    }
    if (message.type === 'error' && message.message) onError?.(message.message);
    if (message.type === 'items' && message.items) onItems?.(message.items, message.occupied);
    if (message.type === 'values' && message.requestId && message.fields) {
      const waiter = waiters.current.get(message.requestId);
      if (!waiter) return;
      clearTimeout(waiter.timer);
      waiters.current.delete(message.requestId);
      waiter.resolve(message.fields);
    }
  }, [onError, onItems, post, sendLoad]);

  const readFields = useCallback(() => new Promise<Record<string, string | boolean>>((resolve, reject) => {
    const requestId = newId();
    const timer = setTimeout(() => {
      waiters.current.delete(requestId);
      queued.current = queued.current.filter((id) => id !== requestId);
      reject(new Error('The reimbursement form is still loading. Wait for it to appear, then try again.'));
    }, 12000);
    waiters.current.set(requestId, { resolve, reject, timer });
    if (loadedRef.current) post({ type: 'read', requestId });
    else queued.current.push(requestId);
  }), [newId, post]);

  return { html, onMessage, postRef, readFields };
}
