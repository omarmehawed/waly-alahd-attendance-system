import { redirect } from "next/navigation";

export default function BiometricDashboardRedirectPage() {
  redirect("/biometric/devices?tab=deviceHealth");
}
