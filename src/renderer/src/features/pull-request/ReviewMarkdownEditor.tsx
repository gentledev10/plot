import { type TextareaHTMLAttributes, useId, useRef, useState } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { useT } from '../language/LanguageProvider';
import styles from './ReviewMarkdownEditor.module.css';

type Props = TextareaHTMLAttributes<HTMLTextAreaElement> & {
  label: string;
  value: string;
};

// External links use the existing Electron HTTPS-only window-open guard.
function safePreviewUrl(value: string): string {
  if (value.startsWith('#')) return value;
  if (
    !/^https:\/\//i.test(value) ||
    [...value].some((char) => char.charCodeAt(0) <= 32 || char.charCodeAt(0) === 127)
  )
    return '';
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname && !url.username && !url.password
      ? url.href
      : '';
  } catch {
    return '';
  }
}

export function ReviewMarkdownEditor({ label, value, ...props }: Props) {
  const t = useT();
  const id = useId();
  const input = useRef<HTMLTextAreaElement>(null);
  const [preview, setPreview] = useState(false);
  const name = props['aria-label'] ?? label;
  return (
    <div className={styles.editor}>
      <div className={styles.toolbar}>
        <label htmlFor={id}>{label}</label>
        <div className={styles.modes}>
          <button
            type="button"
            aria-label={`${t('Write')} ${name}`}
            aria-pressed={!preview}
            disabled={props.disabled}
            onClick={() => {
              setPreview(false);
              requestAnimationFrame(() => input.current?.focus());
            }}
          >
            {t('Write')}
          </button>
          <button
            type="button"
            aria-label={`${t('Preview')} ${name}`}
            aria-pressed={preview}
            disabled={props.disabled}
            onClick={() => setPreview(true)}
          >
            {t('Preview')}
          </button>
        </div>
      </div>
      <textarea {...props} id={id} ref={input} value={value} hidden={preview} />
      {preview && (
        <section className={styles.preview} aria-label={`${t('Markdown preview')} ${name}`}>
          {value.trim() ? (
            <Markdown
              remarkPlugins={[remarkGfm]}
              urlTransform={safePreviewUrl}
              components={{
                a: ({ href, children }) =>
                  href ? (
                    <a
                      href={href}
                      target={href.startsWith('#') ? undefined : '_blank'}
                      rel={href.startsWith('#') ? undefined : 'noopener noreferrer'}
                    >
                      {children}
                    </a>
                  ) : (
                    <span>{children}</span>
                  ),
                img: ({ alt }) => (
                  <span>
                    {alt ? `${alt} — ` : ''}
                    {t('Images are not loaded in preview.')}
                  </span>
                ),
                table: ({ children }) => (
                  <div className={styles.table}>
                    <table>{children}</table>
                  </div>
                ),
              }}
            >
              {value}
            </Markdown>
          ) : (
            <p>{t('Nothing to preview yet.')}</p>
          )}
        </section>
      )}
    </div>
  );
}
