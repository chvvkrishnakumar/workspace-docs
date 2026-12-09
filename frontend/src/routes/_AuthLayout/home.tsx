import { createFileRoute, Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";

const APP_NAME = import.meta.env.VITE_APP_NAME || "Workspace Docs";

export const Route = createFileRoute("/_AuthLayout/home")({
  component: HomePage,
});

function HomePage() {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-background p-4 text-center">
      <div className="max-w-lg space-y-6">
        <h1 className="text-5xl font-bold tracking-tight">{APP_NAME}</h1>
        <p className="text-lg text-muted-foreground">
          Write, organize, and share documents with your team.
        </p>
        <div className="flex items-center justify-center gap-3">
          <Button asChild>
            <Link to="/login">Sign in</Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
