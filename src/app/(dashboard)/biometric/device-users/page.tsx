import { redirect } from "next/navigation";

export default function DeviceUsersRedirectPage() {
  redirect("/biometric/devices?tab=deviceUsers");
}
