import { redirect } from "next/navigation";

export default function DeviceGroupsRedirectPage() {
  redirect("/biometric/devices?tab=deviceGroups");
}
