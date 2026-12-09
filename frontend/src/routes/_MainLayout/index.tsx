import { createFileRoute } from "@tanstack/react-router";
import { DocumentLibrary } from "@/modules/documents/DocumentLibrary";

export const Route = createFileRoute("/_MainLayout/")({
  component: DocumentLibrary,
});
