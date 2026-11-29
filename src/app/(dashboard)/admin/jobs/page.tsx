import { redirect } from "next/navigation";

export default function BackgroundJobsRedirectPage() {
  redirect("/admin/resources?tab=jobs");
}
