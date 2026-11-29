import { redirect } from "next/navigation";

export default function TeamsRedirectPage() {
  redirect("/organization/info?tab=teamsGroups");
}
