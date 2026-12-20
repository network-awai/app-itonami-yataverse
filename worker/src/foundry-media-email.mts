import type { Address, Attachment, Email, Mailbox } from 'postal-mime';
import { isMediaType } from '../../src/osdk/media-references.mts';

export const EML_MEDIA_TYPE = 'message/rfc822';
export type EmailBodyFormat = 'TEXT' | 'HTML';

const maxEmailBytes = 20_000_000;
const emailHeaders = new Set(['from', 'to', 'date', 'subject', 'message-id', 'mime-version']);

export async function parseEml(bytes: Uint8Array): Promise<Email> {
  if (bytes.byteLength > maxEmailBytes) throw new RangeError('Email exceeds the input limit');
  const { default: PostalMime } = await import('postal-mime');
  const email = await PostalMime.parse(bytes, { forceRfc822Attachments: true, attachmentEncoding: 'arraybuffer' });
  if (!email.headers.some(header => emailHeaders.has(header.key))) throw new Error('No RFC 5322 message headers');
  return email;
}

export async function emailBody(email: Email, format: EmailBodyFormat): Promise<string> {
  if (format === 'HTML') {
    if (email.html !== undefined) return email.html;
    if (!email.text) return '';
    return '<pre>' + email.text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;') + '</pre>';
  }
  if (email.text !== undefined) return email.text;
  if (!email.html) return '';
  if (email.html.length > maxEmailBytes) throw new RangeError('Email HTML exceeds the input limit');
  const { convert } = await import('html-to-text');
  return convert(email.html, {
    wordwrap: false,
    limits: { maxInputLength: maxEmailBytes },
    selectors: [{ selector: 'a', options: { ignoreHref: true } }],
  });
}

export function attachmentMediaType(attachment: Attachment): string {
  return isMediaType(attachment.mimeType) ? attachment.mimeType.toLowerCase() : 'application/octet-stream';
}

function mailbox(address: Mailbox) {
  return { emailAddress: address.address, displayName: address.name || undefined };
}

function mailboxGroup(address: Address) {
  if (address.group) {
    return { type: 'group', group: { groupName: address.name, mailboxes: address.group.map(mailbox) } };
  }
  return { type: 'mailbox', mailbox: mailbox(address) };
}

export async function emlMetadata(bytes: Uint8Array<ArrayBuffer>) {
  const email = await parseEml(bytes);
  const author = email.from ?? email.sender;
  const sender = author ? (author.group ?? [author]).map(mailbox) : [];
  const date = email.date === undefined ? NaN : Date.parse(email.date);
  return {
    type: 'email', format: 'EML', sender,
    date: Number.isFinite(date) ? new Date(date).toISOString() : undefined,
    subject: email.subject,
    to: (email.to ?? []).map(mailboxGroup),
    cc: (email.cc ?? []).map(mailboxGroup),
    attachmentCount: email.attachments.length,
    attachments: email.attachments.map((attachment, attachmentIndex) => ({
      attachmentIndex, mimeType: attachmentMediaType(attachment), fileName: attachment.filename ?? undefined,
    })),
  };
}
