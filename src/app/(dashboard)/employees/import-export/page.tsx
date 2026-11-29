import { redirect } from "next/navigation";

export default function EmployeeImportExportRedirectPage() {
  redirect("/employees?modal=import");
}
