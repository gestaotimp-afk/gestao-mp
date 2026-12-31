import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import nodemailer from 'nodemailer';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_SMTP_SENDER = 'gestaotimp@gmail.com';
const ALLOWED_ADMIN_EMAILS = new Set([
  'gestaotimp@gmail.com',
  'gestaotimp@outlook.com.br',
]);

interface FirebaseConfigFile {
  projectId?: string;
}

function loadFirebaseProjectId(): string {
  const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
  if (fs.existsSync(configPath)) {
    const raw = fs.readFileSync(configPath, 'utf8');
    const parsed = JSON.parse(raw) as FirebaseConfigFile;
    if (parsed.projectId) {
      return parsed.projectId;
    }
  }
  return process.env.GOOGLE_CLOUD_PROJECT || 'empyrean-hawk-t8spf';
}

const projectId = loadFirebaseProjectId();
const adminApp = getApps().length > 0 ? getApps()[0] : initializeApp({ projectId });
const adminAuth = getAuth(adminApp);

interface AuthenticatedRequest extends Request {
  adminUser?: DecodedIdToken;
}

async function requireVerifiedTiAdmin(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({
      error: 'Sessão não autenticada. Faça login na Administração de TI antes de enviar e-mails.',
    });
    return;
  }

  const idToken = authHeader.slice('Bearer '.length).trim();
  if (!idToken) {
    res.status(401).json({ error: 'Token de sessão ausente.' });
    return;
  }

  try {
    // Starter-tier compliant token signature verification (no IAM-privileged revocation check)
    const decoded = await adminAuth.verifyIdToken(idToken);
    const email = (decoded.email || '').trim().toLowerCase();
    if (!decoded.email_verified || !ALLOWED_ADMIN_EMAILS.has(email)) {
      res.status(403).json({
        error: 'Acesso restrito à conta oficial verificada da Administração de TI.',
      });
      return;
    }
    req.adminUser = decoded;
    next();
  } catch {
    res.status(401).json({
      error: 'Sessão expirada ou inválida. Atualize a página e faça login novamente.',
    });
  }
}

function getSmtpConfig(): { configured: boolean; user: string; pass: string } {
  const user = (process.env.GMAIL_SMTP_USER || DEFAULT_SMTP_SENDER).trim();
  const rawPass =
    process.env.GMAIL_SMTP_APP_PASSWORD || process.env.Meri_Pobo_TI || '';
  const pass = rawPass.replace(/\s+/g, '').trim();
  return {
    configured: Boolean(user && pass),
    user,
    pass,
  };
}

interface IncomingAttachment {
  filename?: unknown;
  mimeType?: unknown;
  contentBase64?: unknown;
}

interface SendEmailBody {
  to?: unknown;
  subject?: unknown;
  htmlBody?: unknown;
  attachments?: unknown;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const MAX_RECIPIENTS = 20;
const MAX_ATTACHMENTS = 10;
const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024;
const MAX_TOTAL_ATTACHMENTS_BYTES = 20 * 1024 * 1024;
const ALLOWED_ATTACHMENT_MIME_REGEX =
  /^(application\/pdf|image\/(jpeg|png|webp|gif)|video\/(mp4|webm|quicktime|3gpp|x-msvideo|ogg))$/i;

function sanitizeHeaderText(value: string, maxLen: number): string {
  return value.replace(/[\r\n]+/g, ' ').trim().slice(0, maxLen);
}

function defaultExtensionForMime(mimeType: string): string {
  const m = mimeType.toLowerCase();
  if (m === 'application/pdf') return '.pdf';
  if (m === 'image/jpeg') return '.jpg';
  if (m === 'image/png') return '.png';
  if (m === 'image/webp') return '.webp';
  if (m === 'image/gif') return '.gif';
  if (m === 'video/mp4') return '.mp4';
  if (m === 'video/webm') return '.webm';
  if (m === 'video/quicktime') return '.mov';
  if (m === 'video/3gpp') return '.3gp';
  if (m === 'video/x-msvideo') return '.avi';
  if (m === 'video/ogg') return '.ogv';
  return '.bin';
}

function sanitizeAttachmentFilename(value: string, mimeType: string, index: number): string {
  const base = path.basename(value).replace(/[\r\n"<>|:*?\\/]+/g, '_').trim();
  const ext = defaultExtensionForMime(mimeType);
  const safe = base || `anexo-ti-${index + 1}${ext}`;
  return /\.[a-zA-Z0-9]{2,5}$/.test(safe) ? safe : `${safe}${ext}`;
}

async function startServer(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '25mb' }));

  app.get('/api/email-config', requireVerifiedTiAdmin, (_req: Request, res: Response) => {
    const smtp = getSmtpConfig();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      configured: smtp.configured,
      senderEmail: smtp.user,
    });
  });

  app.post('/api/send-email', requireVerifiedTiAdmin, async (req: Request, res: Response) => {
    const smtp = getSmtpConfig();
    if (!smtp.configured) {
      res.status(503).json({
        error:
          'Envio automático SMTP ainda não está configurado. Adicione GMAIL_SMTP_APP_PASSWORD nas variáveis/Secrets do projeto.',
      });
      return;
    }

    const body = (req.body || {}) as SendEmailBody;

    if (!Array.isArray(body.to) || body.to.length === 0 || body.to.length > MAX_RECIPIENTS) {
      res.status(400).json({ error: 'Informe entre 1 e 20 destinatários válidos.' });
      return;
    }

    const validRecipients: string[] = [];
    for (const rawRecipient of body.to) {
      if (typeof rawRecipient !== 'string') {
        res.status(400).json({ error: 'Formato de destinatário inválido.' });
        return;
      }
      const cleaned = rawRecipient.trim();
      if (
        !cleaned ||
        cleaned.length > 254 ||
        /[\r\n]/.test(cleaned) ||
        !EMAIL_REGEX.test(cleaned)
      ) {
        res.status(400).json({ error: `E-mail de destino inválido: ${cleaned || '(vazio)'}` });
        return;
      }
      if (!validRecipients.includes(cleaned)) {
        validRecipients.push(cleaned);
      }
    }

    if (typeof body.subject !== 'string') {
      res.status(400).json({ error: 'Assunto do e-mail é obrigatório.' });
      return;
    }
    const subject = sanitizeHeaderText(body.subject, 200);
    if (!subject) {
      res.status(400).json({ error: 'Assunto do e-mail não pode ficar vazio.' });
      return;
    }

    if (typeof body.htmlBody !== 'string' || !body.htmlBody.trim()) {
      res.status(400).json({ error: 'Corpo do e-mail é obrigatório.' });
      return;
    }
    if (body.htmlBody.length > 200000) {
      res.status(400).json({ error: 'Corpo do e-mail excede o tamanho máximo permitido.' });
      return;
    }

    if (
      !Array.isArray(body.attachments) ||
      body.attachments.length === 0 ||
      body.attachments.length > MAX_ATTACHMENTS
    ) {
      res.status(400).json({ error: `Envie entre 1 e ${MAX_ATTACHMENTS} anexos válidos.` });
      return;
    }

    const preparedAttachments: {
      filename: string;
      content: Buffer;
      contentType: string;
    }[] = [];
    let totalBytes = 0;

    for (let i = 0; i < body.attachments.length; i += 1) {
      const att = body.attachments[i] as IncomingAttachment;
      const mimeType = typeof att?.mimeType === 'string' ? att.mimeType.trim().toLowerCase() : '';
      if (
        !att ||
        typeof att.filename !== 'string' ||
        typeof att.contentBase64 !== 'string' ||
        !ALLOWED_ATTACHMENT_MIME_REGEX.test(mimeType)
      ) {
        res.status(400).json({
          error: 'Anexo inválido. Somente PDFs, imagens e vídeos suportados são permitidos.',
        });
        return;
      }

      const content = Buffer.from(att.contentBase64, 'base64');
      if (content.length === 0 || content.length > MAX_ATTACHMENT_BYTES) {
        res.status(400).json({
          error: 'Um dos arquivos anexados está vazio ou excede o limite de 15 MB.',
        });
        return;
      }
      totalBytes += content.length;
      if (totalBytes > MAX_TOTAL_ATTACHMENTS_BYTES) {
        res.status(400).json({
          error: 'O tamanho total dos anexos excede 20 MB.',
        });
        return;
      }

      preparedAttachments.push({
        filename: sanitizeAttachmentFilename(att.filename, mimeType, i),
        content,
        contentType: mimeType,
      });
    }

    try {
      const transporter = nodemailer.createTransport({
        host: 'smtp.gmail.com',
        port: 465,
        secure: true,
        auth: {
          user: smtp.user,
          pass: smtp.pass,
        },
      });

      const plainText = body.htmlBody
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(p|div|tr|li|h[1-6])>/gi, '\n')
        .replace(/<\/td>/gi, ' | ')
        .replace(/<[^>]+>/g, '')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/\n{3,}/g, '\n\n')
        .trim();

      const info = await transporter.sendMail({
        from: `"Central de TI Meri Pobo" <${smtp.user}>`,
        to: validRecipients.join(', '),
        subject,
        text: plainText,
        html: body.htmlBody,
        attachments: preparedAttachments,
      });

      res.json({
        messageId: info.messageId || '',
        senderEmail: smtp.user,
      });
    } catch (err) {
      const code = (err as { code?: string; responseCode?: number })?.code || '';
      const responseCode = (err as { responseCode?: number })?.responseCode;
      if (code === 'EAUTH' || responseCode === 535) {
        res.status(401).json({
          error:
            'Falha de autenticação no Gmail SMTP. Verifique se GMAIL_SMTP_APP_PASSWORD é uma Senha de App válida de 16 caracteres da conta configurada.',
        });
        return;
      }
      const msg = err instanceof Error ? err.message : 'Erro desconhecido ao enviar SMTP.';
      res.status(502).json({
        error: `Falha no envio via SMTP (${msg}).`,
      });
    }
  });

  app.all('/api/{*splat}', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'Rota de API não encontrada.' });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const apkDir = path.resolve(distDir, 'apk');
    app.get('/apk', (_req: Request, res: Response) => {
      res.redirect(302, '/apk/');
    });
    app.use('/apk', express.static(apkDir));
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`Meri Pobo TI server listening on http://0.0.0.0:${port}`);
  });
}

void startServer();
