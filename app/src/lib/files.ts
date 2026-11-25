import { fetch } from 'expo/fetch';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from './config';
import { reportError } from './errors';
import { supabase } from './supabase';

export type Bucket = 'pay-docs' | 'trip-docs';

const safeFileName = (name: string) => name.replace(/[^\w.\- ]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 120) || 'document';

/**
 * Opens a pay or trip document. The file is fetched with the person's own login, so the
 * database's access rules are checked on every open and there is never a shareable link.
 * It's saved in the app's private cache (cleared each time) and shown with the phone's
 * viewer, where the person can also save or print it.
 */
export async function openFile(bucket: Bucket, path: string, fileName: string, area: string): Promise<boolean> {
  try {
    const { data: s } = await supabase.auth.getSession();
    const token = s.session?.access_token;
    if (!token) throw new Error('Not signed in');
    const url = `${SUPABASE_URL}/storage/v1/object/authenticated/${bucket}/${path.split('/').map(encodeURIComponent).join('/')}`;
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}`, apikey: SUPABASE_ANON_KEY } });
    if (!res.ok) throw new Error(res.status === 400 || res.status === 404 ? 'File not found or not allowed' : `Download failed (${res.status})`);
    const bytes = await res.bytes();

    if (Platform.OS === 'web') {
      const blob = new Blob([bytes]);
      window.open(URL.createObjectURL(blob), '_blank');
      return true;
    }

    const dir = new Directory(Paths.cache, 'documents');
    if (dir.exists) dir.delete(); // don't leave earlier documents lying around
    dir.create();
    const file = new File(dir, safeFileName(fileName));
    file.create();
    await file.write(bytes);
    await Sharing.shareAsync(file.uri, { dialogTitle: fileName, mimeType: guessType(fileName), UTI: guessUti(fileName) });
    return true;
  } catch (err) {
    void reportError(area, err, 'The document could not be opened.');
    return false;
  }
}

function guessType(name: string) {
  const ext = name.split('.').pop()?.toLowerCase();
  return ({ pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', csv: 'text/csv',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' } as Record<string, string>)[ext ?? ''];
}
function guessUti(name: string) {
  const ext = name.split('.').pop()?.toLowerCase();
  return ({ pdf: 'com.adobe.pdf', png: 'public.png', jpg: 'public.jpeg', jpeg: 'public.jpeg' } as Record<string, string>)[ext ?? ''];
}
