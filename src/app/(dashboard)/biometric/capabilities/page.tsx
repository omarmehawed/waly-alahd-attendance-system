import { redirect } from "next/navigation";

export default function DeviceCapabilitiesRedirectPage() {
  redirect("/biometric/devices?tab=deviceHealth");
}
