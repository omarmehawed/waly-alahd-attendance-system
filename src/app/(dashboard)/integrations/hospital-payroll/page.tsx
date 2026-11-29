import { redirect } from "next/navigation";

export default function HospitalPayrollRedirectPage() {
  redirect("/integrations/hospital-hr?tab=hospitalPayroll");
}
