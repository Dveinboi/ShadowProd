import React from "react";

export const metadata = {
  title: "Shadow Production — Release Gate",
  description: "Release-assurance platform with traffic mirroring, differential testing, and statistical verdicts",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, background: "#ffffff", color: "#0f172a" }}>{children}</body>
    </html>
  );
}
