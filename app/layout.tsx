import "./style.css";
import type { ReactNode } from "react";
export const metadata = {
  title: "Private CSV exports · Primitive Systems",
  description:
    "Recover a Next.js report after a lost response and verify the resulting file locally.",
};
export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
