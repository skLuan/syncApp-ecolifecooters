import { randomUUID } from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';

export interface SmtpConfig {
  host: string;
  port: number;
  /** `true` = TLS implícito (puerto 465 en Hostinger); `false` = texto plano o STARTTLS (puerto 587). */
  secure: boolean;
  user?: string;
  pass?: string;
  /** Tiempo máximo total por envío (ms). Evita bloquear `/jobs/run` si el SMTP no responde. */
  timeoutMs?: number;
  /** Nombre enviado en EHLO (por defecto `localhost`). */
  ehloHost?: string;
  /** Permitir continuar sin STARTTLS cuando `secure=false` (útil para servidores locales de test). */
  allowInsecure?: boolean;
}

export interface SmtpMessage {
  from: string;
  to: string[];
  subject: string;
  text: string;
}

export type SmtpSender = (config: SmtpConfig, message: SmtpMessage) => Promise<void>;

interface SmtpResponse {
  code: number;
  lines: string[];
}

/** Elimina CR/LF para impedir inyección de cabeceras SMTP. */
function sanitizeHeader(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

/** Codifica texto UTF-8 en formato RFC 2047 (`=?UTF-8?B?...?=`) para cabeceras como Subject. */
export function encodeMimeWord(value: string): string {
  const clean = sanitizeHeader(value);
  // Si solo contiene ASCII imprimible, se envía tal cual.
  if (/^[\x20-\x7E]*$/.test(clean)) return clean;
  return `=?UTF-8?B?${Buffer.from(clean, 'utf8').toString('base64')}?=`;
}

/** Construye el cuerpo RFC 5322 completo en Base64 (UTF-8 seguro y sin problemas de dot-stuffing). */
export function buildMimeMessage(message: SmtpMessage, ehloHost = 'localhost'): string {
  const from = sanitizeHeader(message.from);
  const to = message.to.map(sanitizeHeader).filter(Boolean);
  const subject = encodeMimeWord(message.subject);
  const date = new Date().toUTCString();
  const domain = from.includes('@') ? from.split('@')[1] : ehloHost;
  const messageId = `<${randomUUID()}@${sanitizeHeader(domain || 'localhost')}>`;
  const bodyBase64 =
    Buffer.from(message.text, 'utf8')
      .toString('base64')
      .match(/.{1,76}/g)
      ?.join('\r\n') ?? '';

  return [
    `Date: ${date}`,
    `From: ${from}`,
    `To: ${to.join(', ')}`,
    `Subject: ${subject}`,
    `Message-ID: ${messageId}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    bodyBase64,
    '',
  ].join('\r\n');
}

class SmtpLineReader {
  private buffer = '';
  private queue: string[] = [];
  private waiters: Array<{ resolve: (line: string) => void; reject: (err: Error) => void }> = [];
  private failure: Error | null = null;
  private socket: net.Socket;

  constructor(socket: net.Socket) {
    this.socket = socket;
    this.attach(socket);
  }

  /** Cambia el socket subyacente (p. ej. tras negociar STARTTLS). */
  replaceSocket(nextSocket: net.Socket): void {
    this.socket.removeAllListeners('data');
    this.socket.removeAllListeners('error');
    this.socket.removeAllListeners('close');
    this.buffer = '';
    this.socket = nextSocket;
    this.attach(nextSocket);
  }

  private attach(sock: net.Socket): void {
    sock.setEncoding('utf8');
    sock.on('data', (chunk: string) => {
      this.buffer += chunk;
      let idx = this.buffer.indexOf('\n');
      while (idx !== -1) {
        const line = this.buffer.slice(0, idx).replace(/\r$/, '');
        this.buffer = this.buffer.slice(idx + 1);
        const waiter = this.waiters.shift();
        if (waiter) waiter.resolve(line);
        else this.queue.push(line);
        idx = this.buffer.indexOf('\n');
      }
    });
    sock.on('error', (err) => this.fail(err));
    sock.on('close', () => this.fail(new Error('Conexión SMTP cerrada inesperadamente')));
  }

  private fail(err: Error): void {
    if (this.failure) return;
    this.failure = err;
    while (this.waiters.length > 0) {
      this.waiters.shift()?.reject(err);
    }
  }

  private nextLine(): Promise<string> {
    const queued = this.queue.shift();
    if (queued !== undefined) return Promise.resolve(queued);
    if (this.failure) return Promise.reject(this.failure);
    return new Promise<string>((resolve, reject) => {
      this.waiters.push({ resolve, reject });
    });
  }

  async readResponse(): Promise<SmtpResponse> {
    const lines: string[] = [];
    while (true) {
      const line = await this.nextLine();
      lines.push(line);
      const match = /^(\d{3})([ -])/.exec(line);
      if (!match) throw new Error(`Respuesta SMTP inválida: ${line}`);
      if (match[2] === ' ') {
        return { code: Number(match[1]), lines };
      }
    }
  }

  async command(cmd: string, expectedCodes: number[]): Promise<SmtpResponse> {
    this.socket.write(`${cmd}\r\n`);
    const res = await this.readResponse();
    if (!expectedCodes.includes(res.code)) {
      throw new Error(`SMTP error ${res.code} en ${cmd.split(' ')[0]}: ${res.lines.join(' | ')}`);
    }
    return res;
  }

  writeRaw(payload: string): void {
    this.socket.write(payload);
  }
}

function connectSocket(config: SmtpConfig): Promise<net.Socket> {
  return new Promise<net.Socket>((resolve, reject) => {
    const onError = (err: Error) => reject(err);
    const sock = config.secure
      ? tls.connect({ host: config.host, port: config.port, servername: config.host }, () => {
          sock.off('error', onError);
          resolve(sock);
        })
      : net.connect({ host: config.host, port: config.port }, () => {
          sock.off('error', onError);
          resolve(sock);
        });
    sock.once('error', onError);
  });
}

function upgradeToTls(socket: net.Socket, host: string): Promise<tls.TLSSocket> {
  return new Promise<tls.TLSSocket>((resolve, reject) => {
    const onError = (err: Error) => reject(err);
    const tlsSock = tls.connect({ socket, servername: host }, () => {
      tlsSock.off('error', onError);
      resolve(tlsSock);
    });
    tlsSock.once('error', onError);
  });
}

/**
 * Envía un correo de texto plano por SMTP estándar (TLS implícito en 465 o STARTTLS en 587)
 * sin dependencias externas. Pensado para el SMTP de Hostinger (ADR-0021).
 */
export async function sendSmtpMail(config: SmtpConfig, message: SmtpMessage): Promise<void> {
  const from = sanitizeHeader(message.from);
  const recipients = message.to.map(sanitizeHeader).filter(Boolean);
  if (!from) throw new Error('SMTP: dirección de remitente vacía');
  if (recipients.length === 0) throw new Error('SMTP: lista de destinatarios vacía');

  const timeoutMs = config.timeoutMs ?? 15_000;
  const ehloHost = sanitizeHeader(config.ehloHost ?? 'localhost') || 'localhost';

  let socket: net.Socket | null = null;
  let timer: NodeJS.Timeout | undefined;

  const run = async (): Promise<void> => {
    socket = await connectSocket(config);
    const reader = new SmtpLineReader(socket);

    const greeting = await reader.readResponse();
    if (greeting.code !== 220) {
      throw new Error(`SMTP greeting inesperado ${greeting.code}: ${greeting.lines.join(' | ')}`);
    }

    let ehlo = await reader.command(`EHLO ${ehloHost}`, [250]);

    if (!config.secure) {
      const supportsStartTls = ehlo.lines.some((l) => /\bSTARTTLS\b/i.test(l));
      if (supportsStartTls) {
        await reader.command('STARTTLS', [220]);
        socket = await upgradeToTls(socket, config.host);
        reader.replaceSocket(socket);
        ehlo = await reader.command(`EHLO ${ehloHost}`, [250]);
      } else if (!config.allowInsecure) {
        throw new Error('SMTP: el servidor no soporta STARTTLS');
      }
    }

    if (config.user) {
      const pass = config.pass ?? '';
      const authLines = ehlo.lines.join(' ');
      if (/\bPLAIN\b/i.test(authLines)) {
        const token = Buffer.from(`\0${config.user}\0${pass}`, 'utf8').toString('base64');
        await reader.command(`AUTH PLAIN ${token}`, [235]);
      } else {
        await reader.command('AUTH LOGIN', [334]);
        await reader.command(Buffer.from(config.user, 'utf8').toString('base64'), [334]);
        await reader.command(Buffer.from(pass, 'utf8').toString('base64'), [235]);
      }
    }

    await reader.command(`MAIL FROM:<${from}>`, [250]);
    for (const rcpt of recipients) {
      await reader.command(`RCPT TO:<${rcpt}>`, [250, 251]);
    }
    await reader.command('DATA', [354]);

    const mime = buildMimeMessage({ ...message, from, to: recipients }, ehloHost);
    reader.writeRaw(`${mime}\r\n.\r\n`);
    const dataRes = await reader.readResponse();
    if (dataRes.code !== 250) {
      throw new Error(`SMTP rechazó el mensaje (${dataRes.code}): ${dataRes.lines.join(' | ')}`);
    }

    try {
      await reader.command('QUIT', [221]);
    } catch {
      // Algunos servidores cierran inmediatamente tras DATA; el mensaje ya fue aceptado.
    }
  };

  try {
    await Promise.race([
      run(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(new Error(`SMTP timeout tras ${timeoutMs} ms (${config.host}:${config.port})`)),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
    if (socket) {
      const s = socket as net.Socket;
      if (!s.destroyed) s.destroy();
    }
  }
}
