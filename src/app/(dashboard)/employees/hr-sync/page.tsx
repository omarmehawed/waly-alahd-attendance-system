import { redirect } from "next/navigation";

export default function EmployeeHrSyncRedirectPage() {
  redirect("/integrations/hospital-hr?tab=hospitalHr");
}
