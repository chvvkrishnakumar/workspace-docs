import type { JSONContent } from "@tiptap/react";
import { isAxiosError } from "axios";
import { axiosClient } from "./axiosClient";

export type DocumentSummary = {
  id: string;
  title: string;
  ownerId: string;
  ownerName: string;
  updatedAt: string;
  access: "owner" | "shared";
};

export type DocumentDetails = DocumentSummary & {
  revision: string;
  content: JSONContent;
  sharedWith: { id: string; name: string; email: string }[];
};

export type DocumentDraft = Pick<DocumentDetails, "title" | "content">;

type DocumentPage = {
  data: DocumentSummary[];
  meta: { totalPages: number };
};

const url = "/api/v1/documents";
const scopeKey = (scope: string) => ["documents", scope] as const;

export const documentKeys = {
  list: (scope: string) => [...scopeKey(scope), "list"] as const,
  detail: (scope: string, id: string) => [...scopeKey(scope), id] as const,
};

export const documentsApi = {
  async list(signal?: AbortSignal) {
    const limit = 50;
    const first = await axiosClient<DocumentPage>({ url, params: { page: 1, limit }, signal });
    const documents = new Map(first.data.map((item) => [item.id, item]));
    for (let page = 2; page <= first.meta.totalPages; page++) {
      const result = await axiosClient<DocumentPage>({ url, params: { page, limit }, signal });
      result.data.forEach((item) => documents.set(item.id, item));
    }
    return [...documents.values()];
  },

  async get(id: string, signal?: AbortSignal) {
    return (await axiosClient<{ data: DocumentDetails }>({ url: `${url}/${id}`, signal })).data;
  },

  async create() {
    return (await axiosClient<{ data: DocumentDetails }>({ url, method: "POST", data: {} })).data;
  },

  async update(id: string, data: DocumentDraft & { revision: string }) {
    return (await axiosClient<{ data: DocumentDetails }>({ url: `${url}/${id}`, method: "PATCH", data })).data;
  },

  async importText(file: File) {
    const data = new FormData();
    data.append("file", file);
    return (await axiosClient<{ data: DocumentDetails }>({ url: `${url}/import`, method: "POST", data })).data;
  },

  async share(id: string, email: string, revision: string) {
    return (await axiosClient<{ data: DocumentDetails }>({
      url: `${url}/${id}/shares`,
      method: "POST",
      data: { email, revision },
    })).data;
  },
};

export function documentError(error: unknown, fallback: string) {
  if (!isAxiosError<{ message?: string; errors?: { message?: string }[] }>(error)) return fallback;
  return error.response?.data?.errors?.[0]?.message ?? error.response?.data?.message ?? fallback;
}

export function isDocumentConflict(error: unknown) {
  return isAxiosError(error) && error.response?.status === 409;
}
