import net from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CompositeNotifier,
  createNotifier,
  EmailNotifier,
  LogNotifier,
} from '../src/core/notifier.js';
import {
  buildMimeMessage,
  encodeMimeWord,
  type SmtpConfig,
  type SmtpMessage,
  sendSmtpMail,
} from '../src/core/smtp.js';

interface FakeSmtpCapture {
  port: number;
  commands: string[];
  rawData: string;
  close: () => Promise<void>;
}

/** Servidor SMTP local mínimo para probar el diálogo completo sin salir a Internet. */
function startFakeSmtpServer(opts?: {
  authMode?: 'PLAIN' | 'LOGIN';
  rejectAuth?: boolean;
  hangAfterGreeting?: boolean;
}): Promise<FakeSmtpCapture> {
  const commands: string[] = [];
  let rawData = '';
  const authMode = opts?.authMode ?? 'PLAIN';

  return new Promise((resolve) => {
    const server = net.createServer((socket) => {
      let buffer = '';
      let inData = false;
      let loginStep = 0;
      socket.write('220 mock.hostinger.local ESMTP Ready\r\n');

      socket.on('data', (chunk) => {
        if (opts?.hangAfterGreeting) return;
        buffer += chunk.toString('utf8');

        while (true) {
          if (inData) {
            const endIdx = buffer.indexOf('\r\n.\r\n');
            if (endIdx === -1) break;
            rawData += buffer.slice(0, endIdx);
            buffer = buffer.slice(endIdx + 5);
            inData = false;
            socket.write('250 2.0.0 OK queued\r\n');
            continue;
          }

          const idx = buffer.indexOf('\r\n');
          if (idx === -1) break;
          const line = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          commands.push(line);

          if (loginStep === 1) {
            loginStep = 2;
            socket.write('334 UGFzc3dvcmQ6\r\n');
          } else if (loginStep === 2) {
            loginStep = 0;
            socket.write(opts?.rejectAuth ? '535 Auth failed\r\n' : '235 2.7.0 Auth OK\r\n');
          } else if (line.startsWith('EHLO')) {
            socket.write(`250-mock.hostinger.local\r\n250 AUTH ${authMode}\r\n`);
          } else if (line.startsWith('AUTH PLAIN')) {
            socket.write(opts?.rejectAuth ? '535 Auth failed\r\n' : '235 2.7.0 Auth OK\r\n');
          } else if (line === 'AUTH LOGIN') {
            loginStep = 1;
            socket.write('334 VXNlcm5hbWU6\r\n');
          } else if (line.startsWith('MAIL FROM:') || line.startsWith('RCPT TO:')) {
            socket.write('250 OK\r\n');
          } else if (line === 'DATA') {
            inData = true;
            socket.write('354 End data with <CR><LF>.<CR><LF>\r\n');
          } else if (line === 'QUIT') {
            socket.write('221 Bye\r\n');
            socket.end();
          } else {
            socket.write('500 Unknown command\r\n');
          }
        }
      });
    });

    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') throw new Error('No port');
      resolve({
        port: addr.port,
        commands,
        get rawData() {
          return rawData;
        },
        close: () => new Promise<void>((res) => server.close(() => res())),
      });
    });
  });
}

describe('SMTP helper (ADR-0021)', () => {
  const servers: FakeSmtpCapture[] = [];
  afterEach(async () => {
    while (servers.length) {
      await servers.pop()?.close();
    }
  });

  it('codifica asuntos con tildes en RFC 2047 y cuerpo en UTF-8 Base64', () => {
    expect(encodeMimeWord('Simple ASCII')).toBe('Simple ASCII');
    expect(encodeMimeWord('Sincronización fallida (order:57550)')).toMatch(/^=\?UTF-8\?B\?.+\?=$/);
    const mime = buildMimeMessage({
      from: 'alertas@ecolifescooters.com',
      to: ['soporte@ecolifescooters.com'],
      subject: 'Total distinto: 19,99 €',
      text: 'Diferencia en Matrícula DGT\nSegunda línea.',
    });
    expect(mime).toContain('Content-Type: text/plain; charset=utf-8');
    expect(mime).toContain('Content-Transfer-Encoding: base64');
    const encodedBody = mime.split('\r\n\r\n')[1]?.replace(/\r\n/g, '') ?? '';
    expect(Buffer.from(encodedBody, 'base64').toString('utf8')).toContain('Matrícula DGT');
  });

  it('envía un correo completo por SMTP con AUTH PLAIN y múltiples destinatarios', async () => {
    const srv = await startFakeSmtpServer({ authMode: 'PLAIN' });
    servers.push(srv);

    await sendSmtpMail(
      {
        host: '127.0.0.1',
        port: srv.port,
        secure: false,
        allowInsecure: true,
        user: 'alertas@ecolifescooters.com',
        pass: 'clave-secreta',
      },
      {
        from: 'alertas@ecolifescooters.com',
        to: ['soporte@ecolifescooters.com', 'contabilidad@ecolifescooters.com'],
        subject: '[ecolife-sync] Sincronización fallida',
        text: 'Job 12 dead tras 5 intentos.',
      },
    );

    expect(srv.commands.some((c) => c.startsWith('AUTH PLAIN '))).toBe(true);
    expect(srv.commands).toContain('MAIL FROM:<alertas@ecolifescooters.com>');
    expect(srv.commands).toContain('RCPT TO:<soporte@ecolifescooters.com>');
    expect(srv.commands).toContain('RCPT TO:<contabilidad@ecolifescooters.com>');
    expect(srv.rawData).toContain('Subject: =?UTF-8?B?');
  });

  it('soporta AUTH LOGIN cuando el servidor no anuncia PLAIN y rechaza credenciales malas', async () => {
    const srvOk = await startFakeSmtpServer({ authMode: 'LOGIN' });
    servers.push(srvOk);

    await sendSmtpMail(
      {
        host: '127.0.0.1',
        port: srvOk.port,
        secure: false,
        allowInsecure: true,
        user: 'u@demo.com',
        pass: 'p123',
      },
      { from: 'u@demo.com', to: ['dest@demo.com'], subject: 'Test', text: 'Hola' },
    );
    expect(srvOk.commands).toContain('AUTH LOGIN');

    const srvBad = await startFakeSmtpServer({ authMode: 'LOGIN', rejectAuth: true });
    servers.push(srvBad);
    await expect(
      sendSmtpMail(
        {
          host: '127.0.0.1',
          port: srvBad.port,
          secure: false,
          allowInsecure: true,
          user: 'u@demo.com',
          pass: 'mal',
        },
        { from: 'u@demo.com', to: ['dest@demo.com'], subject: 'Test', text: 'Hola' },
      ),
    ).rejects.toThrow(/SMTP error 535/);
  });

  it('aborta limpiamente por timeout si el servidor SMTP no responde', async () => {
    const srv = await startFakeSmtpServer({ hangAfterGreeting: true });
    servers.push(srv);
    await expect(
      sendSmtpMail(
        { host: '127.0.0.1', port: srv.port, secure: false, allowInsecure: true, timeoutMs: 120 },
        { from: 'a@demo.com', to: ['b@demo.com'], subject: 'Test', text: 'Hola' },
      ),
    ).rejects.toThrow(/SMTP timeout/);
  });
});

describe('Notifiers (ADR-0021)', () => {
  it('createNotifier devuelve LogNotifier si no hay SMTP configurado', async () => {
    const log = { error: vi.fn() };
    const notifier = createNotifier(
      {
        ALERT_SMTP_HOST: '',
        ALERT_SMTP_PORT: 465,
        ALERT_SMTP_SECURE: true,
        ALERT_SMTP_USER: '',
        ALERT_SMTP_PASS: '',
        ALERT_EMAIL_FROM: '',
        ALERT_EMAIL_TO: [],
        ALERT_SMTP_TIMEOUT_MS: 15_000,
      },
      log,
    );
    expect(notifier).toBeInstanceOf(LogNotifier);
    await notifier.alert('Pedido dead', 'Detalle');
    expect(log.error).toHaveBeenCalledOnce();
  });

  it('createNotifier usa CompositeNotifier (log + email) cuando hay SMTP configurado', async () => {
    const log = { error: vi.fn() };
    const sent: Array<{ cfg: SmtpConfig; msg: SmtpMessage }> = [];
    const notifier = createNotifier(
      {
        PUBLIC_URL: 'https://sync.ecolifescooters.com',
        ALERT_SMTP_HOST: 'smtp.hostinger.com',
        ALERT_SMTP_PORT: 465,
        ALERT_SMTP_SECURE: true,
        ALERT_SMTP_USER: 'alertas@ecolifescooters.com',
        ALERT_SMTP_PASS: 'secreto',
        ALERT_EMAIL_FROM: 'alertas@ecolifescooters.com',
        ALERT_EMAIL_TO: ['ops@ecolifescooters.com'],
        ALERT_SMTP_TIMEOUT_MS: 10_000,
      },
      log,
      async (cfg, msg) => {
        sent.push({ cfg, msg });
      },
    );

    expect(notifier).toBeInstanceOf(CompositeNotifier);
    await notifier.alert('Sincronización fallida (order:57550)', 'SKU ausente');

    expect(log.error).toHaveBeenCalledOnce();
    expect(sent).toHaveLength(1);
    expect(sent[0]?.cfg).toMatchObject({ host: 'smtp.hostinger.com', port: 465, secure: true });
    expect(sent[0]?.msg.subject).toBe('[ecolife-sync] Sincronización fallida (order:57550)');
    expect(sent[0]?.msg.text).toContain('https://sync.ecolifescooters.com/status');
  });

  it('EmailNotifier captura errores SMTP y los deja en log sin romper el procesador', async () => {
    const log = { error: vi.fn() };
    const notifier = new EmailNotifier(
      {
        smtp: { host: 'smtp.hostinger.com', port: 465, secure: true },
        from: 'alertas@ecolifescooters.com',
        to: ['ops@ecolifescooters.com'],
        sender: async () => {
          throw new Error('ECONNREFUSED');
        },
      },
      log,
    );

    await expect(notifier.alert('Total distinto', 'Odoo 10 vs Woo 12')).resolves.toBeUndefined();
    expect(log.error).toHaveBeenCalledWith(
      expect.objectContaining({
        smtpHost: 'smtp.hostinger.com',
        err: expect.stringContaining('ECONNREFUSED'),
      }),
      expect.stringMatching(/No se pudo enviar el email de alerta/),
    );
  });
});
