import { redirect } from "next/navigation";

export default function WorkSessionsRedirectPage() {
  redirect("/attendance/daily?tab=sessions");
}
