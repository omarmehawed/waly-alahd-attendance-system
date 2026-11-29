import { redirect } from "next/navigation";

export default function ZkbioRedirectPage() {
  redirect("/sources?tab=zkbioTime");
}
