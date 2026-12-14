/**
 * Email Service
 *
 * SMTP when SMTP_HOST + SMTP_USER + SMTP_PASSWORD are configured (nodemailer),
 * console fallback otherwise so registration never blocks on mail setup.
 */

import nodemailer, { type Transporter } from 'nodemailer';

export interface EmailService {
  sendVerificationEmail(to: string, token: string): Promise<void>;
  sendPasswordResetEmail(to: string, token: string): Promise<void>;
}

function appBaseUrl(): string {
  return process.env.WEB_APP_URL || process.env.PUBLIC_URL || 'https://content.aitradepulse.com';
}

/** Console fallback — logs the link when SMTP credentials are absent. */
export class ConsoleEmailService implements EmailService {
  async sendVerificationEmail(to: string, token: string): Promise<void> {
    const url = `${appBaseUrl()}/app/verify-email?token=${token}`;
    console.log(`[EMAIL NOT SENT — console-only service, no SMTP] Verification for ${to}: ${url}`);
  }

  async sendPasswordResetEmail(to: string, token: string): Promise<void> {
    const url = `${appBaseUrl()}/app/reset-password?token=${token}`;
    console.log(`[EMAIL NOT SENT — console-only service, no SMTP] Password reset for ${to}: ${url}`);
  }
}

/** SMTP-backed service, selected only when credentials are complete. */
export class SmtpEmailService implements EmailService {
  private transporter: Transporter;
  private from: string;

  constructor() {
    this.from = process.env.SMTP_FROM || process.env.SMTP_USER || 'no-reply@berkahkarya.org';
    const port = Number(process.env.SMTP_PORT || 587);
    this.transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: port === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD },
    });
  }

  private async send(to: string, subject: string, text: string, url: string): Promise<void> {
    await this.transporter.sendMail({
      from: this.from,
      to,
      subject,
      text: `${text}\n\n${url}`,
      html: `<p>${text}</p><p><a href="${url}">${url}</a></p>`,
    });
  }

  async sendVerificationEmail(to: string, token: string): Promise<void> {
    await this.send(
      to,
      'Verify your 1AI Content account',
      'Confirm your email to activate your account:',
      `${appBaseUrl()}/app/verify-email?token=${token}`,
    );
  }

  async sendPasswordResetEmail(to: string, token: string): Promise<void> {
    await this.send(
      to,
      'Reset your 1AI Content password',
      'Reset your password with this link:',
      `${appBaseUrl()}/app/reset-password?token=${token}`,
    );
  }
}

function smtpConfigured(): boolean {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASSWORD);
}

/** Singleton — SMTP when configured, console otherwise. */
export const emailService: EmailService = smtpConfigured() ? new SmtpEmailService() : new ConsoleEmailService();
