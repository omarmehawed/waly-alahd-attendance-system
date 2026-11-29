import { redirect } from "next/navigation";

export default function DeviceCommandsRedirectPage() {
  redirect("/biometric/devices?tab=deviceCommands");
}
