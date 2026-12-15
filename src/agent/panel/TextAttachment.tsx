import { useRef, useState } from 'react'
export function useTextAttachment() {
  const picker = useRef<HTMLInputElement>(null)
  const version = useRef(0)
  const [file, setFile] = useState<{ name: string; text: string } | null>(null)
  const [error, setError] = useState('')
  function clear() {
    version.current++
    setFile(null)
    setError('')
  }
  async function read(f: File) {
    clear()
    const token = version.current
    if (
      !/\.(?:[jt]sx?|py|go|rs|java|md|txt|json|ya?ml|sql|css|html|csv|c|cpp|sh)$/i.test(f.name) ||
      f.size > 128 * 1024
    ) {
      setError('请选择 128 KB 以内的代码或文本文件')
      return
    }
    try {
      const text = await f.text()
      if (token !== version.current) return
      if (!text.trim() || text.includes('\0') || text.length > 32000) {
        setError('请使用非空纯文本，最多 32000 字符')
        return
      }
      setFile({ name: f.name, text })
    } catch {
      if (token === version.current) setError('无法读取文本文件')
    }
  }
  return {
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
