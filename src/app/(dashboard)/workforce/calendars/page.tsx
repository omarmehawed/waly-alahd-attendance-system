import { redirect } from "next/navigation";

export default function CalendarsRedirectPage() {
  redirect("/workforce/shifts?tab=calendars");
}
