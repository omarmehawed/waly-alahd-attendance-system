import { redirect } from "next/navigation";

export default function DeviceRulesRedirectPage() {
  redirect("/workforce/policies?tab=deviceRules");
}
