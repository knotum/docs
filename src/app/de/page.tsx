import { HomePage, homeMetadata } from "@/app/_shared/home";

export const metadata = homeMetadata("de");

export default function Page() {
  return <HomePage locale="de" />;
}
