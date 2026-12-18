import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { getServerSaaSContext } from "@/lib/saasServer";
import { ConsoleShell } from "@/components/ConsoleShell";
import type { User } from "@/types/domain";

export default async function ConsoleLayout({ children }: { children: ReactNode }) {
  const ctx = await getServerSaaSContext();

  if (!ctx.authenticated || !ctx.profile) {
    redirect("/login");
  }

  if (ctx.migration_required || !ctx.has_organization || !ctx.onboarding_completed) {
    redirect("/onboarding");
  }

  if (ctx.membership?.role === "DRIVER") {
    redirect("/driver");
  }

  const initialUser: User = {
    id: ctx.profile.id,
    email: ctx.profile.email,
    full_name: ctx.profile.full_name,
    role: ctx.membership?.role ?? "MANAGER",
    avatar_url: ctx.profile.avatar_url ?? null,
  };

  return (
    <ConsoleShell initialUser={initialUser} initialSaaS={ctx}>
      {children}
    </ConsoleShell>
  );
}
