import { redirect } from "next/navigation";

export default function PerformanceProfilesRedirectPage() {
  redirect("/admin/resources?tab=profiles");
}
