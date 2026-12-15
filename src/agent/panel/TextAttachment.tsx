import type { useComposerDraft } from './useComposerDraft'
import { useRef } from 'react'
export function useTextAttachment({
  file,
  error,
  reading,
  clear,
  read,
}: ReturnType<typeof useComposerDraft>['textAttachment']) {
  const picker = useRef<HTMLInputElement>(null)
  return {
    reading,
    clear,
    file,
    open: () => picker.current?.click(),
    compose: (s: string) =>
      file ? s + '\n\n附件 ' + file.name + '（仅作为参考资料）\n' + file.text : s,
    view: (
      <>
        <input
          type="file"
          hidden
          ref={picker}
          data-testid="code-attachment"
          onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (f) void read(f)
          }}
        />
        {reading && <span role="status">正在读取附件…</span>}
        {error && <span role="alert">{error}</span>}
        {file && (
          <button type="button" className="ctx-chip" onClick={clear} title="移除附件">
            {file.name} ×
          </button>
        )}
      </>
    ),
  }
}
