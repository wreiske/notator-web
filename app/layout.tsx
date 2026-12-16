import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { Providers } from "@/components/Providers";
import { TitleBar } from "@/components/ui/TitleBar";
import "./globals.css";
import "./controls.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  metadataBase: new URL("https://notator.online"),
  title: "Notator Online",
  applicationName: "Notator Online",
  description:
    "Play, edit, and convert Atari ST Notator SL and Creator .SON files to Standard MIDI (.MID) in your browser.",
  referrer: "strict-origin-when-cross-origin",
  icons: {apple: "/studio/mark.png"},
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // Tailwind defines --font-sans and --font-mono on :root. Define their
    // Geist inputs there too, before the custom properties are inherited.
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable}`} suppressHydrationWarning>
      <head>
        {/* Resolve before the first paint, including on a cold static export. */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(() => {
          let theme;
          try { theme = localStorage.getItem("notator.theme"); } catch {}
          if (theme !== "light" && theme !== "dark") {
            theme = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
          }
          document.documentElement.dataset.theme = theme;
        })();`,
          }}
        />
      </head>
      <body className="antialiased flex flex-col h-[100dvh] overflow-hidden">
        <TitleBar />
        <div className="notator-frame flex min-h-0 flex-1 flex-col overflow-y-auto">
          <Providers>{children}</Providers>
        </div>
      </body>
    </html>
  );
}
