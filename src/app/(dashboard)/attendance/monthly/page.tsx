import { redirect } from "next/navigation";

export default function MonthlyAttendanceRedirectPage() {
  redirect("/attendance/daily?tab=monthly");
}
