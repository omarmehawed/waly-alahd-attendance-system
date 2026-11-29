import { redirect } from "next/navigation";

export default function BreaksOvertimeRedirectPage() {
  redirect("/workforce/policies?tab=breakPolicies");
}
