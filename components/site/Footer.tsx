import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { Brand } from "./Shared";
import { ThemeSwitcher } from "@/components/ui/ThemeSwitcher";
import { source, report } from "@/lib/site/meta";

const links = [
  [
    "Studio",
    [
      ["Open player", "/player"],
      [".SON to MIDI converter", "/son-to-midi"],
      ["Features", "/features"],
      ["What’s different", "/whats-new"],
      ["Demo songs", "/demos"],
      ["Community", "/community"],
    ],
  ],
  [
    "Learn",
    [
      ["Getting started", "/guides/getting-started"],
      ["Import old songs", "/guides/upload-son-files"],
      ["Convert .SON to .MID", "/guides/export-midi"],
      ["MIDI setup", "/guides/connect-midi"],
      ["All guides", "/guides"],
      ["Glossary", "/glossary"],
      ["FAQ", "/faq"],
    ],
  ],
  [
    "Project",
    [
      ["About", "/about"],
      ["Compatibility", "/compatibility"],
      ["Test results", report],
      ["GitHub", source],
      ["Report an issue", source + "/issues"],
    ],
  ],
] as const;

export function Footer() {
  return (
    <footer className="nt-footer">
      <div className="nt-container">
        <div className="nt-directory">
          <div>
            <Brand />
            <p>A home for music made with Notator SL and Creator on the Atari ST.</p>
            <div className="nt-theme">
              <span>Appearance</span>
              <ThemeSwitcher />
            </div>
          </div>
          {links.map(([label, group]) => (
            <nav key={label} aria-label={label}>
              <h2>{label}</h2>
              {group.map(([text, url]) =>
                url.startsWith("https:") ? (
                  <a key={url} href={url}>
                    {text}
                    <ArrowUpRight size={13} aria-hidden />
                  </a>
                ) : (
                  <Link prefetch={false} key={url} href={url}>
                    {text}
                  </Link>
                ),
              )}
            </nav>
          ))}
        </div>
        <div className="nt-fine">
          <span>An independent tribute to C-Lab and Emagic.</span>
          <div>
            <Link href="/about#privacy" prefetch={false}>
              Privacy
            </Link>
            <Link href="/files" prefetch={false}>
              My files
            </Link>
            <a href="#main">Back to top ↑</a>
          </div>
        </div>
      </div>
    </footer>
  );
}
