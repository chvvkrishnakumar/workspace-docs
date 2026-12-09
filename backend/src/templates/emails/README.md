# Email Templates

This directory contains all email templates used by the application. Templates are separated from business logic for easy customization and maintenance.

## Directory Structure

```
src/templates/emails/
├── README.md                  # This file
├── password-reset.html        # HTML template for password reset
└── password-reset.txt         # Plain text template for password reset
```

## Template Syntax

Templates use a simple syntax for variable substitution and conditional rendering:

### Variable Substitution
```
{{variableName}}
```
Replaces `{{variableName}}` with the value from the data object.

**Example:**
```html
<p>Hello {{userName}}</p>
```

### Conditional Blocks
```
{{#if variableName}}
  Content to show if variableName is truthy
{{/if}}
```

**Example:**
```html
<p>Hello{{#if userName}} {{userName}}{{/if}},</p>
```
- If `userName` exists: "Hello John Doe,"
- If `userName` is undefined: "Hello,"

## Available Templates

### Password Reset Email

**Files:**
- `password-reset.html` - HTML version
- `password-reset.txt` - Plain text version

**Variables:**
- `userName` (optional) - User's name
- `resetUrl` (required) - Password reset link with token
- `year` (required) - Current year for copyright notice

**Usage in code:**
```typescript
import { getPasswordResetEmail } from "@/lib/email-templates";

const emailContent = getPasswordResetEmail({
  userName: "John Doe",  // optional
  resetUrl: "http://localhost:5173/reset-password?token=abc123",
  year: new Date().getFullYear(),
});

// emailContent.html - HTML version
// emailContent.text - Plain text version
```

## Creating New Email Templates

### 1. Create Template Files

Create both HTML and plain text versions:

```
src/templates/emails/
├── your-template.html
└── your-template.txt
```

### 2. Define TypeScript Interface

Add to `src/lib/email-templates.ts`:

```typescript
export interface YourTemplateEmailData {
  userName?: string;
  someOtherField: string;
  year: number;
}
```

### 3. Create Helper Function

Add to `src/lib/email-templates.ts`:

```typescript
export function getYourTemplateEmail(data: YourTemplateEmailData) {
  return {
    html: loadEmailTemplate("your-template", "html", data),
    text: loadEmailTemplate("your-template", "txt", data),
  };
}
```

### 4. Use in Your Code

```typescript
import { getYourTemplateEmail } from "@/lib/email-templates";

const emailContent = getYourTemplateEmail({
  userName: "John",
  someOtherField: "value",
  year: 2026,
});

await sendEmail({
  to: "user@example.com",
  subject: "Your Subject",
  html: emailContent.html,
  text: emailContent.text,
});
```

## Styling Guidelines

### HTML Templates
- Use inline CSS styles (email clients don't support external stylesheets)
- Keep width under 600px for mobile compatibility
- Use web-safe fonts: Arial, Helvetica, Georgia, Times New Roman
- Test in multiple email clients (Gmail, Outlook, etc.)

### Text Templates
- Keep lines under 78 characters
- Use simple formatting (no markdown)
- Include all essential information from HTML version

## Testing Templates

Run the template rendering test:

```bash
# Create a test file
bun run test-email-templates.ts
```

Example test file:
```typescript
import { getPasswordResetEmail } from "./src/lib/email-templates";

const testData = {
  userName: "Test User",
  resetUrl: "http://localhost:5173/reset-password?token=test123",
  year: new Date().getFullYear(),
};

const emailContent = getPasswordResetEmail(testData);
console.log(emailContent.html);
console.log(emailContent.text);
```

## Best Practices

1. **Always provide both HTML and text versions** - Some email clients only display plain text
2. **Keep templates simple** - Complex HTML often breaks in email clients
3. **Use descriptive variable names** - Make templates easy to understand
4. **Test with real data** - Verify templates render correctly with actual user data
5. **Include fallback content** - Use conditional blocks for optional fields
6. **Keep branding consistent** - Use the same colors, fonts, and style across all emails
7. **Make URLs absolute** - Use full URLs (http://...) not relative paths

## Troubleshooting

### Template Not Found Error
```
Error: Email template not found: template-name.html
```
**Solution:** Check that both `.html` and `.txt` files exist in `src/templates/emails/`

### Variables Not Rendering
```
Hello {{userName}},  // Shows literally as {{userName}}
```
**Solution:** Make sure you're passing the correct data object to the template function

### Conditional Not Working
```
{{#if userName}} content {{/if}}  // Content not showing
```
**Solution:** Check that the variable exists and is truthy in your data object

## Future Enhancements

Consider adding:
- More advanced templating (loops, nested conditionals)
- Email preview tool
- Template version control
- A/B testing support
- Multi-language support
- Email analytics tracking
