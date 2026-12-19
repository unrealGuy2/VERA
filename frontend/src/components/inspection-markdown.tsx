import { Fragment, type ReactNode } from "react";
import {
  parseInline,
  parseMarkdown,
  type MarkdownBlock,
} from "../lib/inspection-response";

function Inline({ source }: { source: string }) {
  return (
    <>
      {parseInline(source).map((segment, index) => {
        if (segment.kind === "strong")
          return <strong key={index}>{segment.text}</strong>;
        if (segment.kind === "em") return <em key={index}>{segment.text}</em>;
        if (segment.kind === "code")
          return <code key={index}>{segment.text}</code>;
        return <Fragment key={index}>{segment.text}</Fragment>;
      })}
    </>
  );
}

function renderBlock(block: MarkdownBlock, index: number): ReactNode {
  switch (block.type) {
    case "heading": {
      const Tag = (["h4", "h4", "h5", "h6"] as const)[block.level - 1];
      return (
        <Tag key={index}>
          <Inline source={block.text} />
        </Tag>
      );
    }
    case "list": {
      const Tag = block.ordered ? "ol" : "ul";
      return (
        <Tag key={index}>
          {block.items.map((item, itemIndex) => (
            <li key={itemIndex}>
              <Inline source={item} />
            </li>
          ))}
        </Tag>
      );
    }
    case "table":
      return (
        <div className="agent-markdown-table" key={index}>
          <table>
            <thead>
              <tr>
                {block.header.map((cell, cellIndex) => (
                  <th key={cellIndex} scope="col">
                    <Inline source={cell} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {row.map((cell, cellIndex) => (
                    <td key={cellIndex}>
                      <Inline source={cell} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "rule":
      return <hr key={index} />;
    default:
      return (
        <p key={index}>
          <Inline source={block.text} />
        </p>
      );
  }
}

export function InspectionMarkdown({ source }: { source: string }) {
  return (
    <div className="agent-response-body is-markdown">
      {parseMarkdown(source).map(renderBlock)}
    </div>
  );
}
