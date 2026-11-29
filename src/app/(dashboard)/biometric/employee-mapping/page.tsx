import { redirect } from "next/navigation";

export default function EmployeeMappingRedirectPage() {
  redirect("/employees?tab=biometricMapping");
}
