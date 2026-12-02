import { type ReactNode, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeHighlight from "rehype-highlight";
import { Check, Copy } from "lucide-react";

function extractText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(extractText).join("");
  }
  if (node && typeof node === "object" && "props" in node) {
    const props = (node as { props?: { children?: ReactNode } }).props;
    return extractText(props?.children);
  }
  return "";
}

function CodeBlock({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);

  const match = /language-([\w+-]+)/.exec(className || "");
  const language = match ? match[1] : "code";
  const rawText = extractText(children).replace(/\n$/, "");

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(rawText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard might be unavailable
    }
  };

  return (
    <div className="my-3 overflow-hidden rounded-xl border border-zinc-700/80 bg-[#1c2128] shadow-sm">
      <div className="flex items-center justify-between border-b border-zinc-700/70 bg-zinc-900/80 px-3.5 py-1.5 text-xs text-zinc-400">
        <span className="font-mono lowercase">{language}</span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="flex items-center gap-1 rounded-md px-2 py-0.5 text-zinc-300 transition-colors hover:bg-zinc-700/70 hover:text-white"
        >
          {copied ? (
            <>
              <Check className="h-3.5 w-3.5 text-emerald-400" />
              <span className="text-emerald-400">Copied</span>
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre>{children}</pre>
    </div>
  );
}

function MarkdownImage({
  src,
  alt,
}: {
  src?: string;
  alt?: string;
}) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return null;
  }

  return (
    <a
      href={src}
      target="_blank"
      rel="noopener noreferrer"
      className="my-2.5 inline-block overflow-hidden rounded-xl border border-zinc-200/80 bg-zinc-100 shadow-xs transition-opacity hover:opacity-95 dark:border-zinc-700/80 dark:bg-zinc-900"
    >
      <img
        src={src}
        alt={alt || "Image"}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="block max-h-60 w-auto max-w-full sm:max-w-sm object-cover"
      />
    </a>
  );
}

export function MarkdownRenderer({ content }: { content: string }) {
  return (
    <div className="markdown-body">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeHighlight]}
        components={{
          pre({ children }) {
            let codeClass = "";
            if (
              children &&
              typeof children === "object" &&
              "props" in children
            ) {
              const childProps = (
                children as { props?: { className?: string } }
              ).props;
              codeClass = childProps?.className || "";
            }
            return <CodeBlock className={codeClass}>{children}</CodeBlock>;
          },
          a({ href, children, ...props }) {
            return (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                {...props}
              >
                {children}
              </a>
            );
          },
          img({ src, alt }) {
            return <MarkdownImage src={src} alt={alt} />;
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
