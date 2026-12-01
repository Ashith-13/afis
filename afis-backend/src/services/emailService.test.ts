import { EmailStubProvider, EmailSmtpProvider, EmailService } from './emailService';

describe('EmailService and Providers', () => {
  describe('EmailStubProvider', () => {
    let stub: EmailStubProvider;

    beforeEach(() => {
      stub = new EmailStubProvider();
    });

    it('should be configured and dispatch email successfully to in-memory buffer', async () => {
      expect(stub.isConfigured()).toBe(true);
      const result = await stub.sendEmail({
        to: 'test@example.com',
        subject: 'Test Verification',
        text: 'Verify at link',
        html: '<p>Verify at link</p>',
        correlationId: 'test-corr-1',
      });

      expect(result.success).toBe(true);
      expect(result.provider).toBe('stub');
      expect(result.messageId).toMatch(/^stub-\d+-[a-f0-9]+$/);

      const messages = stub.getSentMessages();
      expect(messages.length).toBe(1);
      expect(messages[0].to).toBe('test@example.com');
      expect(messages[0].correlationId).toBe('test-corr-1');
    });

    it('should maintain bounded buffer size of 50 items', async () => {
      for (let i = 0; i < 55; i++) {
        await stub.sendEmail({
          to: `user${i}@example.com`,
          subject: `Email ${i}`,
          text: `Body ${i}`,
          html: `<p>Body ${i}</p>`,
        });
      }

      const messages = stub.getSentMessages();
      expect(messages.length).toBe(50);
      expect(stub.getLastSentMessage()?.to).toBe('user54@example.com');
      expect(messages[0].to).toBe('user5@example.com');
    });

    it('should clear buffer cleanly', async () => {
      await stub.sendEmail({
        to: 'user@example.com',
        subject: 'Email',
        text: 'Body',
        html: '<p>Body</p>',
      });
      expect(stub.getSentMessages().length).toBe(1);
      stub.clearBuffer();
      expect(stub.getSentMessages().length).toBe(0);
    });
  });

  describe('EmailSmtpProvider', () => {
    it('should report unconfigured and reject delivery when credentials are missing', async () => {
      const smtp = new EmailSmtpProvider();
      // In test environment without SMTP env vars set
      if (!smtp.isConfigured()) {
        await expect(
          smtp.sendEmail({
            to: 'test@example.com',
            subject: 'Test',
            text: 'Test',
            html: '<p>Test</p>',
          })
        ).rejects.toThrow('SMTP email provider is unconfigured. Legitimate credentials required.');
      }
    });
  });

  describe('EmailService', () => {
    it('should construct verification email with encoded token and send via active provider', async () => {
      const service = EmailService.getInstance();
      const stub = service.getStubProvider();
      stub.clearBuffer();

      const rawToken = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
      const result = await service.sendVerificationEmail('recipient@example.com', rawToken, 'corr-test-id');

      expect(result.success).toBe(true);
      const lastMsg = stub.getLastSentMessage();
      expect(lastMsg?.to).toBe('recipient@example.com');
      expect(lastMsg?.correlationId).toBe('corr-test-id');
      expect(lastMsg?.text).toContain(rawToken);
      expect(lastMsg?.html).toContain(rawToken);
    });
  });
});
