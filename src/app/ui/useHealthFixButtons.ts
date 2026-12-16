import { useContext } from 'react'
import { ComposerDraftContext } from '../../agent/panel/useComposerDraft'

/**
 * 体检胶囊的整图修复和展开后才挂载的单项修复共用草稿。
 * 在胶囊提交 DOM 时同步这两类按钮，保留详情、定位与关闭。实际发送仍由指令栏检查。
 */
export function useHealthFixButtons() {
  const attachment = useContext(ComposerDraftContext)?.textAttachment
  // 每次展开、收起或切换问题列表时都需要收集当前按钮，不能只依赖文件名。
  return (root: HTMLDivElement | null) => {
    if (!root || (!attachment?.reading && !attachment?.file)) return
    const buttons = root.querySelectorAll<HTMLButtonElement>(
      'button.health-capsule-fix-btn, button[data-testid="health-issue-ai"]',
    )
    const restore = Array.from(buttons, (button) => {
      const { disabled } = button
      const title = button.getAttribute('title')
      if (attachment.reading) button.disabled = true
      if (attachment.file) button.title = '本次修复将附带 ' + attachment.file.name
      return () => {
        button.disabled = disabled
        if (title === null) button.removeAttribute('title')
        else button.title = title
      }
    })
    return () => restore.forEach((reset) => reset())
  }
}
