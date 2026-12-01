import crypto from 'crypto';
import env from '../config/env';
import logger from '../utils/logger';

export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  correlationId?: string;
  metadata?: Record<string, any>;
}

export interface EmailDispatchResult {
  messageId: string;
  success: boolean;
  provider: 'stub' | 'smtp';
}

export interface IEmailProvider {
  readonly name: 'stub' | 'smtp';
  isConfigured(): boolean;
  sendEmail(msg: EmailMessage): Promise<EmailDispatchResult>;
}

/**
 * In-memory stub email provider for local development, CI, and test execution.
 * Guaranteed zero network calls, zero DNS resolution, and zero air-gap egress.
 * Retains dispatched messages in a bounded circular buffer for automated test inspection.
 */
export class EmailStubProvider implements IEmailProvider {
  public readonly name = 'stub';
  private sentMessages: EmailMessage[] = [];
  private readonly maxBufferSize = 50;

  public isConfigured(): boolean {
    return true;
  }

  public async sendEmail(msg: EmailMessage): Promise<EmailDispatchResult> {
    const messageId = `stub-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    this.sentMessages.push({ ...msg, metadata: { ...msg.metadata, messageId } });

    if (this.sentMessages.length > this.maxBufferSize) {
      this.sentMessages.shift();
    }

    logger.info('Email recorded by stub provider (not delivered)', {
      correlationId: msg.correlationId,
      provider: 'stub',
      messageId,
      kind: msg.metadata?.kind,
    });

    return {
      messageId,
      success: true,
      provider: 'stub',
    };
  }

  public getSentMessages(): EmailMessage[] {
    return [...this.sentMessages];
  }

  public getLastSentMessage(): EmailMessage | undefined {
    return this.sentMessages[this.sentMessages.length - 1];
  }

  public clearBuffer(): void {
    this.sentMessages = [];
  }
}

/**
 * Production SMTP provider placeholder.
 * Does not implement raw TCP sockets. Acknowledges dependency boundary (e.g. nodemailer)
 * and maintains honest unconfigured state until authorized and provisioned.
 */
export class EmailSmtpProvider implements IEmailProvider {
  public readonly name = 'smtp';

  public isConfigured(): boolean {
    return Boolean(
      env.EMAIL_SMTP_HOST &&
      env.EMAIL_SMTP_USER &&
      env.EMAIL_SMTP_PASS
    );
  }

  public async sendEmail(msg: EmailMessage): Promise<EmailDispatchResult> {
    if (!this.isConfigured()) {
      logger.error('SMTP email dispatch attempted without valid configuration', {
        correlationId: msg.correlationId,
      });
      throw new Error('SMTP email provider is unconfigured. Legitimate credentials required.');
    }

    // In this phase, nodemailer is not authorized or installed in package.json.
    // Rather than writing fragile raw socket SMTP, we throw a definitive unconfigured error.
    throw new Error('External SMTP transport requires approved nodemailer dependency.');
  }
}

/**
 * Unified EmailService orchestrator
 */
export class EmailService {
  private static instance: EmailService;
  private provider: IEmailProvider;
  private stubProvider: EmailStubProvider;

  private constructor() {
    this.stubProvider = new EmailStubProvider();
    if (env.EMAIL_MODE === 'smtp') {
      this.provider = new EmailSmtpProvider();
    } else {
      this.provider = this.stubProvider;
    }
  }

  public static getInstance(): EmailService {
    if (!EmailService.instance) {
      EmailService.instance = new EmailService();
    }
    return EmailService.instance;
  }

  public getStubProvider(): EmailStubProvider {
    return this.stubProvider;
  }

  public isConfigured(): boolean {
    return this.provider.isConfigured();
  }

  public providerName(): 'stub' | 'smtp' {
    return this.provider.name;
  }

  /** Sends an arbitrary message through the configured provider. */
  public async sendEmail(msg: EmailMessage): Promise<EmailDispatchResult> {
    return this.provider.sendEmail(msg);
  }

  /**
   * Sends a password-reset link pointing at the frontend reset page.
   * Never logs the raw token or the link.
   */
  public async sendPasswordResetEmail(to: string, rawToken: string, correlationId?: string): Promise<EmailDispatchResult> {
    const link = `${env.FRONTEND_URL.replace(/\/$/, '')}/reset-password?token=${encodeURIComponent(rawToken)}`;
    return this.provider.sendEmail({
      to,
      subject: 'Reset your AFIS password',
      text: `A password reset was requested for your AFIS account.\n\nSet a new password: ${link}\n\nThis link expires in 30 minutes and can be used once. If you did not request it, ignore this email; your password is unchanged.`,
      html: `<p>A password reset was requested for your AFIS account.</p><p><a href="${link}">Set a new password</a></p><p>This link expires in 30 minutes and can be used once. If you did not request it, ignore this email; your password is unchanged.</p>`,
      correlationId,
      metadata: { kind: 'password-reset', link },
    });
  }

  /**
   * Generates and dispatches an email verification link.
   * Never logs the raw token or full verification URL.
   */
  public async sendVerificationEmail(
    to: string,
    rawToken: string,
    correlationId?: string
  ): Promise<EmailDispatchResult> {
    const baseUrl = env.APP_BASE_URL.replace(/\/$/, '');
    const verificationUrl = `${baseUrl}/api/auth/verify-email?token=${encodeURIComponent(rawToken)}`;

    const subject = 'Verify your AFIS Industry Portal account';
    const text = `Welcome to AFIS 2.0.\n\nPlease verify your email address by opening the following link:\n${verificationUrl}\n\nThis link will expire in 24 hours.\nIf you did not create this account, please ignore this email.`;
    const html = `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
        <h2>AFIS 2.0 Freight Intelligence</h2>
        <p>Welcome to the AFIS Industry Portal. Please verify your business email address to activate your account:</p>
        <p style="margin: 30px 0;">
          <a href="${verificationUrl}" style="background-color: #2563eb; color: #ffffff; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold; display: inline-block;">
            Verify Email Address
          </a>
        </p>
        <p style="color: #64748b; font-size: 14px;">This link will expire in 24 hours.</p>
        <p style="color: #64748b; font-size: 14px;">If the button does not work, copy and paste this link into your browser:<br/>${verificationUrl}</p>
      </div>
    `;

    return this.provider.sendEmail({
      to,
      subject,
      text,
      html,
      correlationId,
      metadata: { kind: 'email-verification', link: verificationUrl },
    });
  }
}

export const emailService = EmailService.getInstance();
export default emailService;
