import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "MIMOX BUILDER AI — Premium AI Development Platform",
  description: "Build, edit, run and test real software in your browser with the Mimo Code engine.",
  icons: {
    icon: "/mimox-logo.jpg",
    shortcut: "/mimox-logo.jpg",
    apple: "/mimox-logo.jpg",
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" dir="ltr">
      <body className="min-h-screen bg-[#0B0B0D] text-[#f5f5f5] antialiased">
        {children}
      </body>
    </html>
  );
}
