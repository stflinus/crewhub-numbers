import { createElement, forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { View } from 'react-native';
import * as Crypto from 'expo-crypto';
import { useExpensePdfChannel, type ExpensePdfHandle } from '../lib/use-expense-pdf-channel';

export type { ExpensePdfHandle };

interface PdfFrame {
  contentWindow: { postMessage: (message: unknown, targetOrigin: string) => void } | null;
}

export const ExpensePdfEditor = forwardRef<ExpensePdfHandle, {
  bytes: Uint8Array;
  height: number;
  weekStart?: string;
  weekEnd?: string;
  onError?: (message: string) => void;
  onItems?: (items: string[], occupied?: boolean[]) => void;
}>(function ExpensePdfEditor({ bytes, height, weekStart, weekEnd, onError, onItems }, ref) {
  const frameRef = useRef<PdfFrame | null>(null);
  const channel = useExpensePdfChannel(
    bytes,
    () => Crypto.randomUUID(),
    onError,
    onItems,
    weekStart && weekEnd ? { weekStart, weekEnd } : null,
  );
  const onMessage = channel.onMessage;
  useImperativeHandle(ref, () => ({ readFields: channel.readFields }), [channel.readFields]);
  useEffect(() => {
    channel.postRef.current = (message) => {
      frameRef.current?.contentWindow?.postMessage(message, '*');
    };
  }, [channel.postRef]);
  useEffect(() => {
    const onWindowMessage = (event: Event) => {
      const message = event as Event & { source?: unknown; data?: unknown };
      if (message.source !== frameRef.current?.contentWindow) return;
      onMessage(message.data);
    };
    window.addEventListener('message', onWindowMessage);
    return () => window.removeEventListener('message', onWindowMessage);
  }, [onMessage]);
  return (
    <View style={{ height, borderWidth: 1, borderColor: '#d8dde3', borderRadius: 8, overflow: 'hidden' }}>
      {createElement('iframe', {
        ref: frameRef,
        title: 'Expense reimbursement form',
        srcDoc: channel.html,
        style: { width: '100%', height: '100%', border: 0, background: '#e6e8eb' },
      })}
    </View>
  );
});
