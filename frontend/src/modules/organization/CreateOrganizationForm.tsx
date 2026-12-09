import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { AlertCircle } from "lucide-react";
import { isAxiosError } from "axios";
import {
  getApiAuthOrganizationList,
  getGetApiAuthOrganizationGetFullOrganizationQueryKey,
  getGetApiAuthOrganizationListQueryKey,
  postApiAuthOrganizationSetActive,
  usePostApiAuthOrganizationCreate,
} from "@/services/organizations";
import { resetActiveOrgCache } from "@/utils/org";

const schema = z.object({
  name: z.string().min(2, "Name must be at least 2 characters"),
  slug: z
    .string()
    .min(2, "Slug must be at least 2 characters")
    .regex(/^[a-z0-9-]+$/, "Lowercase letters, numbers and hyphens only"),
});
type FormData = z.infer<typeof schema>;

const slugify = (s: string) =>
  s
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

export function CreateOrganizationForm({
  onCreated,
}: {
  onCreated?: (organizationId: string) => void | Promise<void>;
}) {
  const [error, setError] = useState<string | null>(null);
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const queryClient = useQueryClient();
  const create = usePostApiAuthOrganizationCreate();

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<FormData>({ resolver: zodResolver(schema), mode: "onChange" });

  // Keep slug in sync with name until the user edits the slug themselves.
  const [slugTouched, setSlugTouched] = useState(false);
  const name = watch("name");
  useEffect(() => {
    if (!slugTouched) setValue("slug", slugify(name ?? ""), { shouldValidate: true });
  }, [name, slugTouched, setValue]);

  const openOrganization = async (organizationId: string) => {
    setOpening(true);
    setError(null);
    try {
      // Better Auth creates the organization in the database, then set-active
      // refreshes the session cookie that the route guard reads on navigation.
      await postApiAuthOrganizationSetActive({ organizationId });
      resetActiveOrgCache();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: getGetApiAuthOrganizationListQueryKey() }),
        queryClient.invalidateQueries({ queryKey: getGetApiAuthOrganizationGetFullOrganizationQueryKey() }),
      ]);
      await onCreated?.(organizationId);
    } catch {
      setError("Your organization was created. Select Continue to try opening it again.");
    } finally {
      setOpening(false);
    }
  };

  const onSubmit = async (data: FormData) => {
    setError(null);
    try {
      const res = await create.mutateAsync({ data });
      const id = res.data?.id;
      if (!id) throw new Error("The server did not return the new organization.");
      setCreatedId(id);
      await openOrganization(id);
    } catch (err) {
      const code = isAxiosError<{ code?: string }>(err) ? err.response?.data.code : undefined;
      if (code === "ORGANIZATION_ALREADY_EXISTS") {
        try {
          const { data: memberships } = await getApiAuthOrganizationList();
          const existingId = memberships?.find((org) => org.slug === data.slug)?.id;
          if (existingId) {
            setCreatedId(existingId);
            await openOrganization(existingId);
            return;
          }
          setError("That slug is already in use. Choose a different slug.");
          return;
        } catch {
          // A failed membership lookup leaves it unclear whether the create completed.
        }
      }
      setError("Could not create the organization. Refresh to check whether it was saved.");
    }
  };

  const errorAlert = error && (
    <Alert variant="destructive">
      <AlertCircle className="h-4 w-4" />
      <AlertDescription>{error}</AlertDescription>
    </Alert>
  );

  if (createdId) {
    return (
      <div className="space-y-4">
        {errorAlert}
        <Button disabled={opening} className="w-full" onClick={() => void openOrganization(createdId)}>
          {opening ? "Opening organization…" : "Continue"}
        </Button>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
      {errorAlert}
      <div className="space-y-2">
        <Label htmlFor="org-name">Organization name</Label>
        <Input id="org-name" placeholder="Acme Inc" {...register("name")} />
        {errors.name && (
          <p className="text-sm text-destructive">{errors.name.message}</p>
        )}
      </div>

      <div className="space-y-2">
        <Label htmlFor="org-slug">Slug</Label>
        <Input
          id="org-slug"
          placeholder="acme"
          {...register("slug", { onChange: () => setSlugTouched(true) })}
        />
        {errors.slug && (
          <p className="text-sm text-destructive">{errors.slug.message}</p>
        )}
      </div>

      <Button type="submit" disabled={isSubmitting} className="w-full">
        {isSubmitting ? "Creating…" : "Create organization"}
      </Button>
    </form>
  );
}
