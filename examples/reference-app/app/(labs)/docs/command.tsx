import { CopyCommand } from "../cli-preview";
import styles from "./docs.module.css";

function tokenClass(token: string, first: boolean) {
  if (!token.trim()) return undefined;
  if (token.startsWith("#")) return styles.comment;
  if (first) return styles.program;
  return token.startsWith("-") ? styles.flag : styles.argument;
}

export function Command({ text }: { text: string }) {
  return (
    <div className={styles.command}>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: Long examples need keyboard scrolling. */}
      <pre tabIndex={0}>
        <code>
          {/* Give whitespace the same element boundary as every other token. */}
          {Array.from(
            text.matchAll(/^#.*|\S+|\s+/gm),
            ({ 0: token, index }) => (
              <span
                key={index}
                className={tokenClass(
                  token,
                  index === 0 || text[index - 1] === "\n",
                )}
              >
                {token}
              </span>
            ),
          )}
        </code>
      </pre>
      <CopyCommand command={text} />
    </div>
  );
}
