import { useState, type FormEvent } from "react";
import { isAxiosError } from "axios";
import { Copy, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { usePostApiAuthOrganizationInviteMember } from "@/services/organizations";

export function InviteWorkspaceMember({ organizationId }: { organizationId: string }) {
  const [email, setEmail] = useState("");
  const [link, setLink] = useState("");
  const [error, setError] = useState("");
  const [copyStatus, setCopyStatus] = useState("");
  const invite = usePostApiAuthOrganizationInviteMember();

  async function createLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setCopyStatus("");
    setLink("");
    try {
      const { data } = await invite.mutateAsync({
        data: { email: email.trim(), organizationId, role: "member", resend: true },
      });
      if (!data?.id) throw new Error("Missing invitation ID");
      setLink(new URL(`/accept-invitation/${encodeURIComponent(data.id)}`, window.location.origin).href);
    } catch (cause) {
      setError(isAxiosError<{ message?: string }>(cause) && cause.response?.data?.message
        ? cause.response.data.message
        : "Could not create the invitation. Try again.");
    }
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link);
      setCopyStatus("Invitation link copied.");
    } catch {
      setCopyStatus("Select the invitation link and copy it manually.");
    }
  }

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm" className="w-full justify-start text-muted-foreground">
          <UserPlus /> Invite people
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Invite to this workspace</DialogTitle>
          <DialogDescription>Share the invitation link with the recipient. They can sign in or create an account using the invited email.</DialogDescription>
        </DialogHeader>
        <form className="space-y-3" onSubmit={createLink}>
          <Label htmlFor="workspace-invite-email">Recipient email</Label>
          <div className="flex flex-wrap gap-2 sm:flex-nowrap">
            <Input
              id="workspace-invite-email"
              type="email"
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
                setLink("");
                setCopyStatus("");
              }}
              disabled={invite.isPending}
              required
            />
            <Button type="submit" disabled={invite.isPending || !email.trim()}>
              {invite.isPending ? "Creating…" : "Create link"}
            </Button>
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </form>
        {link && (
          <div className="space-y-2">
            <Label htmlFor="workspace-invite-link">Invitation link</Label>
            <div className="flex gap-2">
              <Input id="workspace-invite-link" value={link} readOnly onFocus={(event) => event.currentTarget.select()} />
              <Button variant="outline" aria-label="Copy invitation link" onClick={() => void copyLink()}><Copy /></Button>
            </div>
            {copyStatus && <p role="status" className="text-sm text-muted-foreground">{copyStatus}</p>}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
