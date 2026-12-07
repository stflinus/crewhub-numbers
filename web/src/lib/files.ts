import { reportError } from './errors';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from '../config';
import { supabase } from './supabase';
import {
  RECEIPT_NAME_HEADER,
  RECEIPT_SIGN_IN,
  receiptRejection,
  receiptUploadResult,
} from '../../../app/src/numbers/supabase/functions/_shared/receipt-file';

export type Bucket = 'pay-docs' | 'trip-docs' | 'receipts';

export const safeFileName = (name: string) => name.replace(/[^\w.\- ]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 120) || 'document';

export async function uploadExpenseForm(personId: string, bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const file = new File([copy], 'expense-reimbursement.pdf', { type: 'application/pdf' });
  return uploadFile('receipts', personId, file);
}

export async function uploadReceipt(personId: string, file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const rejection = receiptRejection(file.name || 'receipt', bytes.byteLength, bytes);
  if (rejection) throw new Error(rejection);
  const { data: session } = await supabase.auth.getSession();
  const token = session.session?.access_token;
  if (!token) throw new Error(RECEIPT_SIGN_IN);
  const response = await fetch(`${SUPABASE_URL}/functions/v1/receipt-upload`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      apikey: SUPABASE_ANON_KEY,
      'Content-Type': 'application/octet-stream',
      [RECEIPT_NAME_HEADER]: encodeURIComponent(file.name || 'receipt'),
    },
    body: bytes,
  });
  const payload: unknown = await response.json().catch(() => null);
  const path = receiptUploadResult(response.status, payload);
  if (!path.startsWith(`${personId}/`)) throw new Error(RECEIPT_SIGN_IN);
  return path;
}

export async function deleteReceiptFile(path: string): Promise<void> {
  const { error } = await supabase.storage.from('receipts').remove([path]);
  if (error) throw new Error(error.message || 'The receipt file could not be removed.');
}

export async function receiptPreview(path: string): Promise<string | null> {
  const blob = await fetchBlob('receipts', path);
  if (!blob.type.startsWith('image/')) return null;
  return URL.createObjectURL(blob);
}

export async function uploadFile(bucket: Bucket, folder: string, file: File): Promise<string> {
  const path = `${folder}/${crypto.randomUUID()}-${safeFileName(file.name)}`;
  const { error } = await supabase.storage.from(bucket).upload(path, file, {
    contentType: file.type || 'application/octet-stream',
    upsert: false,
  });
  if (error) throw new Error(error.message);
  return path;
}

async function fetchBlob(bucket: Bucket, path: string): Promise<Blob> {
  // download() goes through the storage access rules on every request, so there is
  // never a permanent link that could be shared.
  const { data, error } = await supabase.storage.from(bucket).download(path);
  if (error || !data) throw new Error(error?.message ?? 'File not found');
  return data;
}

/**
 * Opens a document in a new tab. The tab is opened immediately on the click (before
 * any loading) so phone browsers don't treat it as a pop-up and block it.
 */
export function viewFile(bucket: Bucket, path: string, fileName: string, area: string, onOpened?: () => void) {
  const win = window.open('', '_blank');
  if (win) {
    win.document.title = fileName;
    win.document.body.style.cssText = 'font-family:system-ui,sans-serif;padding:24px;color:#444';
    win.document.body.textContent = `Opening ${fileName}…`;
  }
  fetchBlob(bucket, path)
    .then((blob) => {
      const url = URL.createObjectURL(blob);
      if (win && !win.closed) win.location.href = url;
      else saveBlob(blob, fileName); // pop-ups fully disabled: fall back to a download
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      onOpened?.();
    })
    .catch((err) => {
      if (win && !win.closed) win.close();
      void reportError(area, err, 'This document could not be opened.');
    });
}

export async function downloadFile(bucket: Bucket, path: string, fileName: string, area: string, onOpened?: () => void) {
  try {
    saveBlob(await fetchBlob(bucket, path), fileName);
    onOpened?.();
  } catch (err) {
    void reportError(area, err, 'This document could not be downloaded.');
  }
}

function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
