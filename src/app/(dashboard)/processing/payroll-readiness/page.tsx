import { redirect } from "next/navigation";

export default function PayrollReadinessRedirectPage() {
  redirect("/processing/periods?tab=payrollReadiness");
}
