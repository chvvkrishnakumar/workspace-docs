import { readFileSync } from "fs";
import { join } from "path";

/**
 * Simple template renderer
 * Supports basic variable replacement: {{variableName}}
 * Supports conditional blocks: {{#if condition}}...{{/if}}
 */
function renderTemplate(template: string, data: Record<string, any>): string {
  let result = template;

  // Handle conditional blocks: {{#if variable}}...{{/if}}
  result = result.replace(/\{\{#if\s+(\w+)\}\}([\s\S]*?)\{\{\/if\}\}/g, (match, variable, content) => {
    return data[variable] ? content : "";
  });

  // Handle variable replacements: {{variable}}
  result = result.replace(/\{\{(\w+)\}\}/g, (match, variable) => {
    return data[variable] !== undefined ? String(data[variable]) : "";
  });

  return result;
}

/**
 * Load and render an email template
 */
export function loadEmailTemplate(
  templateName: string,
  format: "html" | "txt",
  data: Record<string, any>
): string {
  const templatesDir = join(process.cwd(), "src", "templates", "emails");
  const templatePath = join(templatesDir, `${templateName}.${format}`);

  try {
    const template = readFileSync(templatePath, "utf-8");
    return renderTemplate(template, data);
  } catch (error) {
    console.error(`Failed to load email template: ${templatePath}`, error);
    throw new Error(`Email template not found: ${templateName}.${format}`);
  }
}

/**
 * Email template data types
 */
export interface PasswordResetEmailData {
  userName?: string;
  resetUrl: string;
  year: number;
}

/**
 * Get password reset email content
 */
export function getPasswordResetEmail(data: PasswordResetEmailData) {
  return {
    html: loadEmailTemplate("password-reset", "html", data),
    text: loadEmailTemplate("password-reset", "txt", data),
  };
}
