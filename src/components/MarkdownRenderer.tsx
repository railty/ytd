import { createContext, type ReactNode, useContext, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeHighlight from "rehype-highlight";
import {
  Check,
  Copy,
  FileText,
  Film,
  Image as ImageIcon,
  Volume2,
} from "lucide-react";
import { useAppStore } from "../store/useAppStore";

const IsInsidePreContext = createContext(false);

const VIDEO_EXTS = new Set([
  "mp4",
  "webm",
  "mkv",
  "mov",
  "m4v",
  "avi",
  "ogv",
  "ts",
  "flv",
  "wmv",
]);
const AUDIO_EXTS = new Set([
  "mp3",
  "wav",
  "m4a",
  "ogg",
  "flac",
  "aac",
  "opus",
  "wma",
]);
const IMAGE_EXTS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "bmp",
  "svg",
]);
const DOC_EXTS = new Set([
  "srt",
  "vtt",
  "ass",
  "txt",
  "md",
  "json",
  "csv",
  "pdf",
  "zip",
]);

function getFileExtension(text: string): string | null {
  const trimmed = text.trim();
  if (
    trimmed.length < 3 ||
    trimmed.length > 260 ||
    trimmed.includes("\n") ||
    trimmed.includes("\r") ||
    /^(https?:\/\/|mailto:|--?|\$)/i.test(trimmed)
  ) {
    return null;
  }
  const match = /\.([a-z0-9]{2,5})$/i.exec(trimmed);
  if (!match) return null;
  const ext = match[1].toLowerCase();
  if (
    VIDEO_EXTS.has(ext) ||
    AUDIO_EXTS.has(ext) ||
    IMAGE_EXTS.has(ext) ||
    DOC_EXTS.has(ext)
  ) {
    return ext;
  }
  return null;
}

function isExternalHref(href: string): boolean {
  return /^(https?:\/\/|mailto:|#)/i.test(href.trim());
}

function WorkspaceFileLink({
  fileRef,
  ext,
  label,
}: {
  fileRef: string;
  ext: string | null;
  label?: ReactNode;
}) {
  const openFileFromChat = useAppStore((s) => s.openFileFromChat);
  const [notFound, setNotFound] = useState(false);

  const isVideo = ext !== null && VIDEO_EXTS.has(ext);
  const isAudio = ext !== null && AUDIO_EXTS.has(ext);
  const isImage = ext !== null && IMAGE_EXTS.has(ext);
  const isMedia = isVideo || isAudio || isImage;

  const handleClick = async (e: React.MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    const ok = await openFileFromChat(fileRef, {
      openExternal: e.ctrlKey || e.metaKey,
    });
    if (!ok) {
      setNotFound(true);
      window.setTimeout(() => setNotFound(false), 2000);
    }
  };

  return (
    <button
      type="button"
      onClick={(e) => void handleClick(e)}
      title={
        notFound
          ? "File not found in workspace"
          : isMedia
            ? "Click to open in Media Player (Ctrl+Click to open with default app)"
            : "Click to open file"
      }
      className="inline-flex max-w-full cursor-pointer items-center gap-1 rounded-md border border-indigo-200/80 bg-indigo-50/80 px-1.5 py-0.5 align-baseline font-mono text-[0.85em] text-indigo-700 transition-colors hover:border-indigo-400 hover:bg-indigo-100/90 hover:underline dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-300 dark:hover:border-indigo-400/60 dark:hover:bg-indigo-500/25"
    >
      {isVideo ? (
        <Film className="h-3.5 w-3.5 shrink-0" />
      ) : isAudio ? (
        <Volume2 className="h-3.5 w-3.5 shrink-0" />
      ) : isImage ? (
        <ImageIcon className="h-3.5 w-3.5 shrink-0" />
      ) : (
        <FileText className="h-3.5 w-3.5 shrink-0" />
      )}
      <span className="break-all text-left">{label ?? fileRef}</span>
      {notFound && (
        <span className="ml-0.5 shrink-0 font-sans text-[10px] text-amber-600 dark:text-amber-400">
          (not found)
        </span>
      )}
    </button>
  );
}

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

function MarkdownCode({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLElement>) {
  const insidePre = useContext(IsInsidePreContext);
  if (!insidePre && !className) {
    const text = extractText(children);
    const ext = getFileExtension(text);
    if (ext) {
      return <WorkspaceFileLink fileRef={text.trim()} ext={ext} />;
    }
  }
  return (
    <code className={className} {...props}>
      {children}
    </code>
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
            return (
              <IsInsidePreContext.Provider value={true}>
                <CodeBlock className={codeClass}>{children}</CodeBlock>
              </IsInsidePreContext.Provider>
            );
          },
          code(props) {
            return <MarkdownCode {...props} />;
          },
          a({ href, children, ...props }) {
            if (href && !isExternalHref(href)) {
              let decoded = href;
              try {
                decoded = decodeURIComponent(href);
              } catch {
                // Keep raw href if malformed percent-encoding
              }
              return (
                <WorkspaceFileLink
                  fileRef={decoded}
                  ext={getFileExtension(decoded)}
                  label={children}
                />
              );
            }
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
