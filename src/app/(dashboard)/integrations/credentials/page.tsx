import { redirect } from "next/navigation";

export default function CredentialsRedirectPage() {
  redirect("/integrations/hospital-hr?tab=credentials");
}
