export interface EmailAttachment {
  filename: string;
  bytes: Uint8Array;
  mimeType: string;
}

export interface SendGmailReportParams {
  accessToken: string;
  to: string[];
  subject: string;
  htmlBody: string;
  attachments: EmailAttachment[];
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function wrapBase64(base64: string): string {
  return base64.replace(/.{1,76}/g, '$&\r\n').replace(/\r\n$/, '');
}

function utf8ToBase64(text: string): string {
  const encoder = new TextEncoder();
  return uint8ArrayToBase64(encoder.encode(text));
}

function encodeMimeHeaderUtf8(text: string): string {
  return `=?UTF-8?B?${utf8ToBase64(text)}?=`;
}

function toBase64Url(bytes: Uint8Array): string {
  return uint8ArrayToBase64(bytes)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export function parseRecipientEmails(raw: string): { valid: string[]; invalid: string[] } {
  const parts = raw
    .split(/[;,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  const valid: string[] = [];
  const invalid: string[] = [];

  for (const part of parts) {
    if (emailRegex.test(part)) {
      if (!valid.includes(part)) valid.push(part);
    } else {
      invalid.push(part);
    }
  }
  return { valid, invalid };
}

export async function sendMonthlyPdfsViaGmail(
  params: SendGmailReportParams
): Promise<{ messageId: string }> {
  const boundary = `----MeriPoboTI_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

  const lines: string[] = [
    `To: ${params.to.join(', ')}`,
    `Subject: ${encodeMimeHeaderUtf8(params.subject)}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    wrapBase64(utf8ToBase64(params.htmlBody)),
    '',
  ];

  for (const att of params.attachments) {
    const safeFilename = att.filename.replace(/[\r\n"]/g, '');
    lines.push(
      `--${boundary}`,
      `Content-Type: ${att.mimeType}; name="${safeFilename}"`,
      `Content-Disposition: attachment; filename="${safeFilename}"`,
      'Content-Transfer-Encoding: base64',
      '',
      wrapBase64(uint8ArrayToBase64(att.bytes)),
      ''
    );
  }

  lines.push(`--${boundary}--`, '');

  const mimeString = lines.join('\r\n');
  const rawBytes = new TextEncoder().encode(mimeString);
  const raw = toBase64Url(rawBytes);

  const response = await fetch(
    'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ raw }),
    }
  );

  if (!response.ok) {
    let errDetail = `Erro ${response.status}`;
    try {
      const errJson = (await response.json()) as { error?: { message?: string } };
      if (errJson?.error?.message) {
        errDetail = errJson.error.message;
      }
    } catch {
      // Ignore JSON parse fallback
    }

    if (response.status === 401 || response.status === 403) {
      throw new Error(
        `SESSION_EXPIRED:${errDetail}`
      );
    }
    throw new Error(errDetail);
  }

  const data = (await response.json()) as { id?: string };
  return { messageId: data.id || '' };
}

export interface SmtpEmailConfig {
  configured: boolean;
  senderEmail: string;
  source?: 'server' | 'local_dpapi';
}

export interface SendServerSmtpParams {
  idToken: string;
  to: string[];
  subject: string;
  htmlBody: string;
  attachments: EmailAttachment[];
}

export interface SaveLocalSmtpConfigParams {
  idToken: string;
  senderEmail: string;
  appPassword: string;
}

export async function fetchSmtpEmailConfig(
  idToken: string
): Promise<SmtpEmailConfig | null> {
  try {
    const response = await fetch('/api/email-config', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
      cache: 'no-store',
    });
    if (!response.ok) {
      return null;
    }
    const data = (await response.json()) as Partial<SmtpEmailConfig>;
    if (typeof data.configured !== 'boolean') {
      return null;
    }
    return {
      configured: data.configured,
      senderEmail: data.senderEmail || 'gestaotimp@gmail.com',
      source: data.source === 'local_dpapi' ? 'local_dpapi' : 'server',
    };
  } catch {
    // Graceful fallback when running inside older offline Windows static server
    return null;
  }
}

export async function saveLocalSmtpConfig(
  params: SaveLocalSmtpConfigParams
): Promise<SmtpEmailConfig> {
  const response = await fetch('/api/local-smtp-config', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      senderEmail: params.senderEmail,
      appPassword: params.appPassword,
    }),
  });

  if (!response.ok) {
    let errMsg = `Erro ${response.status} ao salvar configuração SMTP neste computador.`;
    try {
      const errJson = (await response.json()) as { error?: string };
      if (errJson?.error) {
        errMsg = errJson.error;
      }
    } catch {
      // Ignore JSON parse fallback
    }
    throw new Error(errMsg);
  }

  const data = (await response.json()) as Partial<SmtpEmailConfig>;
  return {
    configured: Boolean(data.configured),
    senderEmail: data.senderEmail || params.senderEmail,
    source: 'local_dpapi',
  };
}

export async function clearLocalSmtpConfig(idToken: string): Promise<SmtpEmailConfig> {
  const response = await fetch('/api/local-smtp-config', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ action: 'clear' }),
  });

  if (!response.ok) {
    let errMsg = `Erro ${response.status} ao remover configuração SMTP deste computador.`;
    try {
      const errJson = (await response.json()) as { error?: string };
      if (errJson?.error) {
        errMsg = errJson.error;
      }
    } catch {
      // Ignore JSON parse fallback
    }
    throw new Error(errMsg);
  }

  return {
    configured: false,
    senderEmail: 'gestaotimp@gmail.com',
    source: 'local_dpapi',
  };
}

export async function sendMonthlyPdfsViaServerSmtp(
  params: SendServerSmtpParams
): Promise<{ messageId: string; senderEmail: string }> {
  const response = await fetch('/api/send-email', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      to: params.to,
      subject: params.subject,
      htmlBody: params.htmlBody,
      attachments: params.attachments.map((att) => ({
        filename: att.filename,
        mimeType: att.mimeType,
        contentBase64: uint8ArrayToBase64(att.bytes),
      })),
    }),
  });

  if (!response.ok) {
    let errMsg = `Erro ${response.status} ao enviar e-mail automático.`;
    try {
      const errJson = (await response.json()) as { error?: string };
      if (errJson?.error) {
        errMsg = errJson.error;
      }
    } catch {
      // Ignore JSON parse fallback
    }
    throw new Error(errMsg);
  }

  const data = (await response.json()) as { messageId?: string; senderEmail?: string };
  return {
    messageId: data.messageId || '',
    senderEmail: data.senderEmail || 'gestaotimp@gmail.com',
  };
}

