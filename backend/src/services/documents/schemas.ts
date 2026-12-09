import { z } from "zod";

export const maxImportBytes = 128 * 1024;
export const maxContentBytes = 512 * 1024;
export const titleSchema = z.string().trim().min(1).max(120);
const revisionSchema = z.string().uuid();

const nodeSchema = z.object({
  type: z.enum(["doc", "paragraph", "heading", "bulletList", "orderedList", "listItem", "hardBreak", "text"]),
  content: z.array(z.unknown()).optional(),
  text: z.string().min(1).optional(),
  marks: z.array(z.object({ type: z.enum(["bold", "italic", "underline"]) }).strict()).max(3).optional(),
  attrs: z.object({
    level: z.number().int().min(1).max(3).optional(),
    start: z.number().int().min(1).max(1_000_000).optional(),
    type: z.enum(["1", "a", "A", "i", "I"]).nullable().optional(),
  }).strict().optional(),
}).strict();

type NodeKind = z.infer<typeof nodeSchema>["type"];
const blockTypes: NodeKind[] = ["paragraph", "heading", "bulletList", "orderedList"];
const inlineTypes: NodeKind[] = ["text", "hardBreak"];
const childTypes: Record<NodeKind, NodeKind[]> = {
  doc: blockTypes,
  listItem: blockTypes,
  paragraph: inlineTypes,
  heading: inlineTypes,
  bulletList: ["listItem"],
  orderedList: ["listItem"],
  text: [],
  hardBreak: [],
};

const docShape = z.object({
  type: z.literal("doc"),
  content: z.array(z.unknown()).min(1),
}).strict();

function validDocument(root: z.infer<typeof docShape>): boolean {
  const pending: { value: unknown; allowed: NodeKind[]; depth: number }[] = [
    { value: root, allowed: ["doc"], depth: 0 },
  ];
  let count = 0;

  while (pending.length) {
    const { value, allowed, depth } = pending.pop()!;
    if (++count > 20_000 || depth > 25) return false;
    const parsed = nodeSchema.safeParse(value);
    if (!parsed.success) return false;
    const { type, content = [], text, marks, attrs } = parsed.data;
    if (!allowed.includes(type) || (type === "text") !== (text !== undefined)) return false;
    if (marks && !inlineTypes.includes(type)) return false;

    const isList = type === "bulletList" || type === "orderedList";
    if ((isList || type === "listItem") && content.length === 0) return false;
    if (type === "listItem" && (content[0] as { type?: string } | null)?.type !== "paragraph") return false;
    if (type === "heading") {
      if (!attrs?.level || attrs.start !== undefined || attrs.type !== undefined) return false;
    } else if (attrs && (type !== "orderedList" || attrs.level !== undefined)) {
      return false;
    }

    for (const child of content) {
      pending.push({ value: child, allowed: childTypes[type], depth: depth + 1 });
    }
  }
  return Buffer.byteLength(JSON.stringify(root)) <= maxContentBytes;
}

export const documentContentSchema = docShape
  .refine(validDocument, "Unsupported or oversized rich-text document")
  .describe("Structured rich text with paragraphs, headings, bold, italic, underline, and lists.");

export const recipientSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string().email(),
});

export const documentSummarySchema = z.object({
  id: z.string().uuid(),
  title: titleSchema,
  ownerId: z.string(),
  ownerName: z.string(),
  updatedAt: z.string().datetime(),
  access: z.enum(["owner", "shared"]),
});

export const documentSchema = documentSummarySchema.extend({
  revision: revisionSchema,
  content: documentContentSchema,
  sharedWith: z.array(recipientSchema),
});

export const createDocumentSchema = z.object({ title: titleSchema.optional() }).strict();
export const updateDocumentSchema = z.object({
  revision: revisionSchema,
  title: titleSchema.optional(),
  content: documentContentSchema.optional(),
}).strict().refine(({ title, content }) => title !== undefined || content !== undefined, "Provide a title or document content");

export const grantAccessSchema = z.object({
  email: z.string().trim().email().max(254),
  revision: revisionSchema,
}).strict();

export const storedDocumentSchema = documentSummarySchema.omit({ access: true }).extend({
  organizationId: z.string(),
  revision: revisionSchema,
  content: documentContentSchema,
  sharedWith: z.array(recipientSchema).max(100),
});

export type DocumentContent = z.infer<typeof documentContentSchema>;
export type StoredDocument = z.infer<typeof storedDocumentSchema>;
export type UpdateDocument = z.infer<typeof updateDocumentSchema>;
export type Recipient = z.infer<typeof recipientSchema>;
