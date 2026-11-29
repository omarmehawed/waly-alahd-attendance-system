import { redirect } from "next/navigation";

export default function EmployeeStatementsRedirectPage() {
  redirect("/attendance/daily?tab=statements");
}
