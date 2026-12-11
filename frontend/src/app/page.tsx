import { redirect } from "next/navigation";

export default function Home() {
  redirect("/students"); // every role starts here; the dashboard is admin-only
}
