import { redirect } from "next/navigation";

export default function RosterRedirectPage() {
  redirect("/workforce/shifts?tab=rosterBoard");
}
