import nodemailer from "nodemailer";
import type { Transporter } from "nodemailer";

/**
 * Email Service - Singleton SMTP transporter
 * Creates a single transporter instance that's reused across all email sends
 */
class EmailService {
  private static instance: EmailService;
  private transporter: Transporter | null = null;

  private constructor() {
    this.initializeTransporter();
  }

  /**
   * Get the singleton instance
   */
  public static getInstance(): EmailService {
    if (!EmailService.instance) {
      EmailService.instance = new EmailService();
    }
    return EmailService.instance;
  }

  /**
   * Initialize the SMTP transporter
   */
  private initializeTransporter(): void {
    try {
      this.transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT || 587),
        secure: process.env.SMTP_SECURE === "true",
        auth: {
          user: process.env.SMTP_USER,
          pass: process.env.SMTP_PASS,
        },
      });

      console.log("📧 Email service initialized");
    } catch (error) {
      console.error("Failed to initialize email service:", error);
      this.transporter = null;
    }
  }

  /**
   * Get the transporter instance
   */
  public getTransporter(): Transporter {
    if (!this.transporter) {
      throw new Error("Email transporter not initialized");
    }
    return this.transporter;
  }

  /**
   * Send an email
   */
  public async sendEmail(options: {
    to: string | string[];
    subject: string;
    html: string;
    text: string;
    from?: string;
  }): Promise<void> {
    if (!this.transporter) {
      throw new Error("Email transporter not initialized. Check SMTP configuration.");
    }

    try {
      const from = options.from || process.env.EMAIL_FROM || process.env.SMTP_USER;

      await this.transporter.sendMail({
        from,
        to: options.to,
        subject: options.subject,
        html: options.html,
        text: options.text,
      });

      console.log(`📧 Email sent to: ${Array.isArray(options.to) ? options.to.join(", ") : options.to}`);
    } catch (error) {
      console.error("Failed to send email:", error);
      throw error;
    }
  }

  /**
   * Verify SMTP connection (useful for health checks)
   */
  public async verifyConnection(): Promise<boolean> {
    if (!this.transporter) {
      return false;
    }

    try {
      await this.transporter.verify();
      console.log("✅ Email service connection verified");
      return true;
    } catch (error) {
      console.error("❌ Email service connection failed:", error);
      return false;
    }
  }
}

// Export singleton instance
export const emailService = EmailService.getInstance();

// Export convenience function
export async function sendEmail(options: {
  to: string | string[];
  subject: string;
  html: string;
  text: string;
  from?: string;
}): Promise<void> {
  return emailService.sendEmail(options);
}
