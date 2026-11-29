import { redirect } from "next/navigation";

export default function DeviceDiagnosticsRedirectPage() {
  redirect("/biometric/devices?tab=deviceHealth");
}
