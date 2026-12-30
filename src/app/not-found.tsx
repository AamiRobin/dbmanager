import Link from "next/link";
import { Database, Home, Server } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export default function NotFoundPage() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4">
      <Card className="w-full max-w-md text-center">
        <CardHeader>
          <div className="mx-auto mb-3 flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <Database className="size-6" />
          </div>
          <CardTitle className="text-lg">Page Not Found</CardTitle>
          <CardDescription>
            The requested server, project, or route could not be found.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex items-center justify-center gap-2">
          <Button asChild size="sm">
            <Link href="/">
              <Home className="size-4" />
              Dashboard
            </Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link href="/servers">
              <Server className="size-4" />
              Servers
            </Link>
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
