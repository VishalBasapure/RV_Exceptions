import { redirect } from "next/navigation";
import { getRoleLandingPath, getServerSaaSContext } from "@/lib/saasServer";
import { LandingHome } from "@/components/LandingHome";

export default async function HomePage() {
  const ctx = await getServerSaaSContext();

  if (!ctx.authenticated) {
    return <LandingHome />;
  }

  if (ctx.migration_required || !ctx.has_organization || !ctx.onboarding_completed) {
    redirect("/onboarding");
  }

  redirect(getRoleLandingPath(ctx.membership?.role));
}
