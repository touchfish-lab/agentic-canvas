import type { TemplateId } from '../templates'

/** 模板卡片里的轻量线框预览,纯 SVG,不依赖画布渲染层。 */
export function TemplatePreview({ template }: { template: TemplateId }) {
  if (template === 'flow') {
    return (
      <svg viewBox="0 0 160 64" className="template-preview-svg" aria-hidden="true">
        <rect x="10" y="22" width="36" height="20" rx="4" />
        <rect x="62" y="22" width="36" height="20" rx="4" />
        <rect x="114" y="22" width="36" height="20" rx="4" />
        <line x1="46" y1="32" x2="62" y2="32" />
        <line x1="98" y1="32" x2="114" y2="32" />
      </svg>
    )
  }
  if (template === 'architecture') {
    return (
      <svg viewBox="0 0 160 64" className="template-preview-svg" aria-hidden="true">
        <rect x="30" y="8" width="100" height="10" rx="3" />
        <rect x="30" y="27" width="100" height="10" rx="3" />
        <rect x="30" y="46" width="100" height="10" rx="3" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 160 64" className="template-preview-svg" aria-hidden="true">
      <rect x="58" y="23" width="44" height="18" rx="7" />
      <rect x="8" y="8" width="34" height="14" rx="4" />
      <rect x="118" y="8" width="34" height="14" rx="4" />
      <rect x="8" y="42" width="34" height="14" rx="4" />
      <rect x="118" y="42" width="34" height="14" rx="4" />
      <line x1="42" y1="20" x2="58" y2="28" />
      <line x1="118" y1="20" x2="102" y2="28" />
      <line x1="42" y1="44" x2="58" y2="36" />
      <line x1="118" y1="44" x2="102" y2="36" />
    </svg>
  )
}
