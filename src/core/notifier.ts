import { errorMessage } from './errors.js';
import { type SmtpConfig, type SmtpSender, sendSmtpMail } from './smtp.js';

/**
 * Alertas al equipo cuando un job pasa a `dead` o un total no cuadra (ADR-0021).
 */
export interface Notifier {
  alert(subject: string, body: string): Promise<void>;
}

type Logger = {
  info?: (obj: object, msg?: string) => void;
  error: (obj: object, msg?: string) => void;
};

export class LogNotifier implements Notifier {
  constructor(private readonly log: Logger) {}

  async alert(subject: string, body: string): Promise<void> {
    this.log.error({ alert: true, body }, `ALERTA: ${subject}`);
  }
}

export interface EmailNotifierOptions {
  smtp: SmtpConfig;
  from: string;
  to: string[];
  subjectPrefix?: string;
  publicUrl?: string;
  sender?: SmtpSender;
}

/**
 * Envía alertas por email mediante SMTP (por ejemplo, el correo de Hostinger).
 * Nunca propaga excepciones hacia el procesador de jobs: si el SMTP falla, deja traza en log.
 */
export class EmailNotifier implements Notifier {
  private readonly sender: SmtpSender;
  private readonly subjectPrefix: string;

  constructor(
    private readonly opts: EmailNotifierOptions,
    private readonly log: Logger,
  ) {
    this.sender = opts.sender ?? sendSmtpMail;
    this.subjectPrefix = opts.subjectPrefix ?? '[ecolife-sync]';
  }

  async alert(subject: string, body: string): Promise<void> {
    const fullSubject = this.subjectPrefix ? `${this.subjectPrefix} ${subject}` : subject;
    const footer = this.opts.publicUrl
      ? `\n\n---\nServicio: ${this.opts.publicUrl}\nEstado: ${this.opts.publicUrl.replace(/\/$/, '')}/status`
      : '';
    try {
      await this.sender(this.opts.smtp, {
        from: this.opts.from,
        to: this.opts.to,
        subject: fullSubject,
        text: `${body}${footer}`,
      });
    } catch (err) {
      this.log.error(
        { alert: true, smtpHost: this.opts.smtp.host, err: errorMessage(err) },
        `No se pudo enviar el email de alerta (${subject})`,
      );
    }
  }
}

/** Ejecuta varios notificadores en orden (siempre log + email si está activo). */
export class CompositeNotifier implements Notifier {
  constructor(private readonly notifiers: Notifier[]) {}

  async alert(subject: string, body: string): Promise<void> {
    for (const notifier of this.notifiers) {
      await notifier.alert(subject, body);
    }
  }
}

export interface NotifierEnvConfig {
  PUBLIC_URL?: string;
  ALERT_SMTP_HOST: string;
  ALERT_SMTP_PORT: number;
  ALERT_SMTP_SECURE: boolean;
  ALERT_SMTP_USER: string;
  ALERT_SMTP_PASS: string;
  ALERT_EMAIL_FROM: string;
  ALERT_EMAIL_TO: string[];
  ALERT_SMTP_TIMEOUT_MS: number;
}

/** Crea el notificador según la configuración: `LogNotifier` siempre, + `EmailNotifier` si hay SMTP. */
export function createNotifier(
  config: NotifierEnvConfig,
  log: Logger,
  sender?: SmtpSender,
): Notifier {
  const logNotifier = new LogNotifier(log);
  if (!config.ALERT_SMTP_HOST || config.ALERT_EMAIL_TO.length === 0) {
    return logNotifier;
  }

  const from = config.ALERT_EMAIL_FROM || config.ALERT_SMTP_USER;
  const emailNotifier = new EmailNotifier(
    {
      smtp: {
        host: config.ALERT_SMTP_HOST,
        port: config.ALERT_SMTP_PORT,
        secure: config.ALERT_SMTP_SECURE,
        user: config.ALERT_SMTP_USER || undefined,
        pass: config.ALERT_SMTP_PASS || undefined,
        timeoutMs: config.ALERT_SMTP_TIMEOUT_MS,
      },
      from,
      to: config.ALERT_EMAIL_TO,
      publicUrl: config.PUBLIC_URL,
      sender,
    },
    log,
  );
  return new CompositeNotifier([logNotifier, emailNotifier]);
}
