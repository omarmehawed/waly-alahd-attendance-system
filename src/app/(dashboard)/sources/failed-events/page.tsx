import { redirect } from "next/navigation";

export default function FailedEventsRedirectPage() {
  redirect("/biometric/raw-transactions?tab=failed");
}
