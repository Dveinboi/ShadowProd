import React from "react";
import "./globals.css";

export const metadata = {
  title: "Shadow Production — Release Assurance Console",
  description:
    "Live traffic mirroring, structural diff engine, statistical canary verdicts, ML classification, and Gemini AI triage.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
