import { redirect } from "next/navigation";

export default function EmployeeGroupsRedirectPage() {
  redirect("/organization/teams");
}
