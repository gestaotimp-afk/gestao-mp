export interface CredentialsTxtPayload {
  title: string;
  fullName?: string;
  login: string;
  email?: string;
  password: string;
  note?: string;
  filePrefix?: string;
}

function sanitizeFilenamePart(raw: string): string {
  return (
    raw
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9._-]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'conta'
  );
}

export function buildCredentialsTxtContent(payload: CredentialsTxtPayload): string {
  const nowStr = new Date().toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const lines: string[] = [
    '====================================================',
    `  ${payload.title}`,
    '  Meri Pobo Agropecuária Ltda — Departamento de TI',
    '====================================================',
    '',
  ];

  if (payload.fullName) {
    lines.push(`Nome Completo : ${payload.fullName}`);
  }
  lines.push(`Login / Acesso: ${payload.login}`);
  if (payload.email && payload.email !== payload.login) {
    lines.push(`E-mail Sistema: ${payload.email}`);
  }
  lines.push(`Senha         : ${payload.password}`);
  lines.push(`Data/Hora     : ${nowStr}`);

  if (payload.note) {
    lines.push('');
    lines.push(`Observação    : ${payload.note}`);
  }

  lines.push('');
  lines.push('Guarde este arquivo em local seguro.');
  lines.push('====================================================');
  lines.push('');

  // CRLF line endings ensure crisp formatting in Windows Notepad (Bloco de Notas)
  return lines.join('\r\n');
}

export function downloadCredentialsTxtFile(payload: CredentialsTxtPayload): string {
  const filename = `${payload.filePrefix || 'Acesso'}_${sanitizeFilenamePart(payload.login)}.txt`;
  const content = buildCredentialsTxtContent(payload);
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);

  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1500);

  return filename;
}
