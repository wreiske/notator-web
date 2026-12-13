import Link from "next/link";
import type { Table } from "@/lib/site/types";
import { Fragment } from "react";

// A deliberately small inline format shared with the plain-text guide export.
// Text is rendered by React. No article content passes through an HTML parser.
export function Text({ children }: { children: string }) {
  return (
    <>
      {children.split(/(\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\)|`[^`]+`)/g).map((chunk, i) => {
        if (i % 2 === 0) return <Fragment key={i}>{chunk}</Fragment>;
        if (chunk.startsWith("**")) return <strong key={i}>{chunk.slice(2, -2)}</strong>;
        if (chunk.startsWith("`")) return <code key={i}>{chunk.slice(1, -1)}</code>;
        const split = chunk.indexOf("](");
        const href = chunk.slice(split + 2, -1),
          name = chunk.slice(1, split);
        return href.startsWith("/") ? (
          <Link key={i} href={href} prefetch={false}>
            {name}
          </Link>
        ) : (
          <a key={i} href={href}>
            {name}
          </a>
        );
      })}
    </>
  );
}

export function InfoTable({ rows, caption }: { rows: Table; caption: string }) {
  const [head, ...body] = rows;
  return (
    <div className="nt-table">
      <table>
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            {head.map((label) => (
              <th scope="col" key={label}>
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {body.map((row, i) => (
            <tr key={i}>
              {row.map((cell, j) =>
                j === 0 ? (
                  <th scope="row" key={j}>
                    <Text>{cell}</Text>
                  </th>
                ) : (
                  <td key={j}>
                    <Text>{cell}</Text>
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
