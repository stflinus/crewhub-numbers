import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { useExpensePdfChannel, type ExpensePdfHandle } from '../../../app/src/numbers/lib/use-expense-pdf-channel';

export type { ExpensePdfHandle };

const reimbursementViewerUrl = `${import.meta.env.BASE_URL}reimbursement-viewer.html`;

export const ExpensePdfFrame = forwardRef<ExpensePdfHandle, {
  bytes: Uint8Array;
  weekStart?: string;
  weekEnd?: string;
  onError?: (message: string) => void;
  onItems?: (items: string[], occupied?: boolean[]) => void;
}>(function ExpensePdfFrame({ bytes, weekStart, weekEnd, onError, onItems }, ref) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const channel = useExpensePdfChannel(
    bytes,
    () => crypto.randomUUID(),
    onError,
    onItems,
    weekStart && weekEnd ? { weekStart, weekEnd } : null,
    null,
  );
  const onMessage = channel.onMessage;
  useImperativeHandle(ref, () => ({ readFields: channel.readFields }), [channel.readFields]);
  useEffect(() => {
    channel.postRef.current = (message) => {
      frameRef.current?.contentWindow?.postMessage(message, '*');
    };
  }, [channel.postRef]);
  useEffect(() => {
    const onWindowMessage = (event: MessageEvent) => {
      if (event.source !== frameRef.current?.contentWindow) return;
      onMessage(event.data);
    };
    window.addEventListener('message', onWindowMessage);
    return () => window.removeEventListener('message', onWindowMessage);
  }, [onMessage]);
  return (
    <iframe
      ref={frameRef}
      title="Expense reimbursement form"
      src={reimbursementViewerUrl}
      style={{ width: '100%', height: 820, border: '1px solid #d8dde3', borderRadius: 8, background: '#e6e8eb' }}
    />
  );
});
