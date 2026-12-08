import * as Crypto from 'expo-crypto';
import { fetch } from 'expo/fetch';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from '../../lib/config';
import { reportError } from '../../lib/errors';
import {
  RECEIPT_NAME_HEADER,
  RECEIPT_SIGN_IN,
  receiptRejection,
  receiptUploadResult,
} from '../supabase/functions/_shared/receipt-file';
import { supabase } from './supabase';

const safeFileName = (name: string) => name.replace(/[^\w.\- ]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 120) || 'receipt';

function guessType(name: string): string | undefined {
  const ext = name.split('.').pop()?.toLowerCase();
  return ({
    pdf: 'application/pdf',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    heic: 'image/heic',
    webp: 'image/webp',
  } as Record<string, string>)[ext ?? ''];
}

interface UploadableFile {
  arrayBuffer(): Promise<ArrayBuffer>;
  readonly type?: string;
}

export async function pickReceiptFile(): Promise<{ file: UploadableFile; fileName: string } | null> {
  if (Platform.OS === 'web') {
    return await new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png';
      let settled = false;
      const finish = (value: { file: UploadableFile; fileName: string } | null) => {
        if (settled) return;
        settled = true;
        input.remove();
        resolve(value);
      };
      input.addEventListener('change', () => {
        const file = input.files?.[0];
        finish(file ? { file, fileName: file.name || 'receipt' } : null);
      });
      input.addEventListener('cancel', () => finish(null));
      document.body.appendChild(input);
      input.click();
    });
  }
  const picked = await File.pickFileAsync({ mimeTypes: ['application/pdf', 'image/jpeg', 'image/png'] });
  if (picked.canceled) return null;
  return { file: picked.result, fileName: picked.result.name || 'receipt' };
}

/** Stores the filled reimbursement PDF beside receipts, under the same private folder rules. */
export async function uploadExpenseForm(personId: string, bytes: Uint8Array): Promise<string> {
  const path = `${personId}/${Crypto.randomUUID()}-expense-reimbursement.pdf`;
  const body = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const { error } = await supabase.storage.from('receipts').upload(path, body, {
    contentType: 'application/pdf',
    upsert: false,
  });
  if (error) throw new Error(error.message || 'The reimbursement form could not be uploaded.');
  return path;
}

export async function deleteReceiptFile(path: string): Promise<void> {
  const { error } = await supabase.storage.from('receipts').remove([path]);
  if (error) throw new Error(error.message || 'The receipt file could not be removed.');
}

/** Stores a receipt at people.id/uuid-fileName in the private receipts bucket. */
export async function uploadReceipt(personId: string, file: UploadableFile, fileName: string): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const rejection = receiptRejection(fileName, bytes.byteLength, bytes);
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
      [RECEIPT_NAME_HEADER]: encodeURIComponent(fileName),
    },
    body: bytes,
  });
  const payload: unknown = await response.json().catch(() => null);
  const path = receiptUploadResult(response.status, payload);
  if (!path.startsWith(`${personId}/`)) throw new Error(RECEIPT_SIGN_IN);
  return path;
}

/**
 * Downloads a private receipt with the signed-in person. A denial comes back as Object not found
 * and is not written to the error log.
 */
export async function openReceipt(path: string, fileName: string): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const { data: session } = await supabase.auth.getSession();
    const token = session.session?.access_token;
    if (!token) return { ok: false, message: 'Not signed in' };
    const url = `${SUPABASE_URL}/storage/v1/object/authenticated/receipts/${path.split('/').map(encodeURIComponent).join('/')}`;
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}`, apikey: SUPABASE_ANON_KEY } });
    if (!res.ok) {
      if (res.status === 400 || res.status === 404) return { ok: false, message: 'Object not found' };
      throw new Error(`Download failed (${res.status})`);
    }
    const bytes = await res.bytes();
    if (Platform.OS === 'web') {
      const type = res.headers.get('content-type') || '';
      const blob = new Blob([bytes], type ? { type } : undefined);
      window.open(URL.createObjectURL(blob), '_blank');
      return { ok: true };
    }
    const dir = new Directory(Paths.cache, 'receipts');
    if (dir.exists) dir.delete();
    dir.create();
    const saved = new File(dir, safeFileName(fileName));
    saved.create();
    await saved.write(bytes);
    await Sharing.shareAsync(saved.uri, { dialogTitle: fileName, mimeType: guessType(fileName) });
    return { ok: true };
  } catch (err) {
    void reportError('expenses/receipt', err, 'The receipt could not be opened.');
    return { ok: false, message: 'The receipt could not be opened.' };
  }
}

/** Image receipts preview in the page. Other files open with the existing receipt viewer. */
export async function previewReceipt(path: string, fileName: string): Promise<{ imageUrl: string | null; message?: string }> {
  if (Platform.OS !== 'web') {
    const opened = await openReceipt(path, fileName);
    return opened.ok ? { imageUrl: null } : { imageUrl: null, message: opened.message };
  }
  try {
    const { data: session } = await supabase.auth.getSession();
    const token = session.session?.access_token;
    if (!token) return { imageUrl: null, message: 'Not signed in' };
    const url = `${SUPABASE_URL}/storage/v1/object/authenticated/receipts/${path.split('/').map(encodeURIComponent).join('/')}`;
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}`, apikey: SUPABASE_ANON_KEY } });
    if (!res.ok) return { imageUrl: null, message: res.status === 400 || res.status === 404 ? 'Object not found' : 'The receipt could not be opened.' };
    const type = res.headers.get('content-type') || '';
    const bytes = await res.bytes();
    const blob = new Blob([bytes], type ? { type } : undefined);
    const objectUrl = URL.createObjectURL(blob);
    if (type.startsWith('image/')) return { imageUrl: objectUrl };
    window.open(objectUrl, '_blank');
    return { imageUrl: null };
  } catch (err) {
    void reportError('expenses/receipt', err, 'The receipt could not be opened.');
    return { imageUrl: null, message: 'The receipt could not be opened.' };
  }
}
