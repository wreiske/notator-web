import type { ReactNode } from "react";
import { Newsreader } from "next/font/google";
import { Header } from "@/components/site/Header";
import { Footer } from "@/components/site/Footer";
import "./site.css";
import "./sections.css";
import "./reading.css";

const ink = Newsreader({
  subsets: ["latin"],
  style: "italic",
  weight: "500",
  display: "swap",
  variable: "--nt-italic",
});

export default function PublicSite({ children }: { children: ReactNode }) {
  return (
    <div className={"nt-site " + ink.variable} data-notator-site="">
      <a href="#main" className="nt-skip">
        Skip to content
      </a>
      <Header />
      <main id="main" tabIndex={-1}>
        {children}
      </main>
      <Footer />
    </div>
  );
}
