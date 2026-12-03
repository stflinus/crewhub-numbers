import * as Crypto from 'expo-crypto';
import { fetch } from 'expo/fetch';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from '../../lib/config';
import { reportError } from '../../lib/errors';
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

export async function pickReceiptFile(): Promise<{ file: File; fileName: string } | null> {
  const picked = await File.pickFileAsync({ mimeTypes: ['image/*', 'application/pdf'] });
  if (picked.canceled) return null;
  return { file: picked.result, fileName: picked.result.name || 'receipt' };
}

/** Stores a receipt at people.id/uuid-fileName in the private receipts bucket. */
export async function uploadReceipt(personId: string, file: File, fileName: string): Promise<string> {
  const path = `${personId}/${Crypto.randomUUID()}-${safeFileName(fileName)}`;
  const body = await file.arrayBuffer();
  const contentType = file.type || guessType(fileName) || 'application/octet-stream';
  const { error } = await supabase.storage.from('receipts').upload(path, body, { contentType, upsert: false });
  if (error) throw new Error(error.message);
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
      const blob = new Blob([bytes]);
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
