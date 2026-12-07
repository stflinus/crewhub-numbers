/** Receipt files are PDF, JPG, JPEG, or PNG, and at most 10 MB. The check uses the file bytes, not the browser type. */

export const RECEIPT_MAX_BYTES = 10 * 1024 * 1024;

export const RECEIPT_TOO_LARGE =
  'This receipt is larger than 10 MB. Choose a smaller PDF, JPG, or PNG.';
export const RECEIPT_EMPTY = 'This receipt file is empty.';
export const RECEIPT_TYPE = 'This receipt must be a PDF, JPG, or PNG file.';
export const RECEIPT_RENAMED =
  'This file is not a PDF, JPG, or PNG. Renaming the file does not change its type.';
export const RECEIPT_NAME_HEADER = 'x-receipt-name';
export const RECEIPT_UPLOAD_FAILED = 'This receipt could not be uploaded.';
export const RECEIPT_SIGN_IN = 'Sign in again before attaching a receipt.';

export type ReceiptKind = 'pdf' | 'jpeg' | 'png';

export const RECEIPT_CONTENT_TYPE: Record<ReceiptKind, string> = {
  pdf: 'application/pdf',
  jpeg: 'image/jpeg',
  png: 'image/png',
};

export function receiptExtension(name: string): string {
  const base = name.split(/[/\\]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return '';
  return base.slice(dot + 1).toLowerCase();
}

export function receiptKindFromExtension(extension: string): ReceiptKind | null {
  if (extension === 'pdf') return 'pdf';
  if (extension === 'jpg' || extension === 'jpeg') return 'jpeg';
  if (extension === 'png') return 'png';
  return null;
}

/** The signature must be the start of the file. A later header does not count. */
export function receiptKindFromBytes(bytes: Uint8Array): ReceiptKind | null {
  if (
    bytes.length >= 8
    && bytes[0] === 0x89
    && bytes[1] === 0x50
    && bytes[2] === 0x4e
    && bytes[3] === 0x47
    && bytes[4] === 0x0d
    && bytes[5] === 0x0a
    && bytes[6] === 0x1a
    && bytes[7] === 0x0a
  ) {
    return 'png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (bytes.length >= 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) {
    return 'pdf';
  }
  return null;
}

export function receiptRejection(fileName: string, byteLength: number, bytes: Uint8Array): string | null {
  const size = Math.max(byteLength, bytes.length);
  if (size === 0) return RECEIPT_EMPTY;
  if (size > RECEIPT_MAX_BYTES) return RECEIPT_TOO_LARGE;
  const named = receiptKindFromExtension(receiptExtension(fileName));
  if (!named) return RECEIPT_TYPE;
  const actual = receiptKindFromBytes(bytes);
  if (!actual || actual !== named) return RECEIPT_RENAMED;
  return null;
}

/** Storage name for a file that already passed receiptRejection. Never the generated form name. */
export function receiptStorageName(fileName: string): string {
  const kind = receiptKindFromExtension(receiptExtension(fileName));
  const extension = kind === 'jpeg' && receiptExtension(fileName) === 'jpeg' ? 'jpeg' : kind ?? 'pdf';
  const cleaned = fileName.replace(/[^\w.\- ]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 120);
  const stem = cleaned.replace(/\.[^.]+$/, '').replace(/[. ]+$/g, '').trim() || 'receipt';
  const name = `${stem}.${extension}`;
  if (name.toLowerCase() === 'expense-reimbursement.pdf' || name.toLowerCase().endsWith('-expense-reimbursement.pdf')) {
    return `receipt.${extension}`;
  }
  return name;
}

export function receiptUploadResult(status: number, payload: unknown): string {
  const body = payload && typeof payload === 'object' ? payload as { path?: unknown; error?: unknown } : {};
  if (status < 200 || status >= 300) {
    throw new Error(typeof body.error === 'string' && body.error ? body.error : RECEIPT_UPLOAD_FAILED);
  }
  if (typeof body.path !== 'string' || body.path.length === 0) throw new Error(RECEIPT_UPLOAD_FAILED);
  return body.path;
}
