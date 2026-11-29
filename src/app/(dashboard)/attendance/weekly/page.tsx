import { redirect } from "next/navigation";

export default function WeeklyAttendanceRedirectPage() {
  redirect("/attendance/daily?tab=weekly");
}
