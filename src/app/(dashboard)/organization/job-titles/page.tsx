import { redirect } from "next/navigation";

export default function JobTitlesRedirectPage() {
  redirect("/organization/info?tab=jobTitles");
}
