import { redirect } from "next/navigation";
import { getOptionalSessionActor } from "@/security/rbac";

export default async function HomePage() {
  const actor = await getOptionalSessionActor();
  if (!actor) redirect("/login");
  redirect("/dashboard");
}
