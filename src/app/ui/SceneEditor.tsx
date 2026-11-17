/** 场景内容编辑器:直接修改持久化 SceneSpec,保存后由 reflow_scene 一条事务重排。 */

import { useEffect, useState } from 'react'
import type { SceneElement } from '../../shared/element'
import type {
  ComparisonTableSpec,
  ProductMindmapSpec,
  ProductPosterSpec,
  SceneSpec,
  TimelineSpec,
} from '../../canvas/layout/types'
import { validateSceneSpec } from '../../canvas/layout/validate'

interface SceneEditorProps {
  readonly scene: SceneElement
  readonly onClose: () => void
  readonly onSave: (spec: SceneSpec) => Promise<void>
}

function parseSpec(scene: SceneElement): SceneSpec {
  const checked = validateSceneSpec(scene.spec)
  if (checked.ok) return checked.spec
  return {
    template: 'timeline',
    title: scene.title,
    events: [
      { year: '第 1 年', detail: '请补充事件' },
      { year: '第 2 年', detail: '请补充事件' },
    ],
  }
}

const inputClass = 'scene-editor-input'

function TextField({
  label,
  value,
  onChange,
  placeholder,
}: {
  readonly label: string
  readonly value: string
  readonly onChange: (value: string) => void
  readonly placeholder?: string
}) {
  return (
    <label className="scene-editor-field">
      <span>{label}</span>
      <input
        className={inputClass}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  )
}

function TextAreaField({
  label,
  value,
  onChange,
  rows = 3,
}: {
  readonly label: string
  readonly value: string
  readonly onChange: (value: string) => void
  readonly rows?: number
}) {
  return (
    <label className="scene-editor-field">
      <span>{label}</span>
      <textarea
        className={inputClass}
        rows={rows}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  )
}

export function SceneEditor({ scene, onClose, onSave }: SceneEditorProps) {
  const [spec, setSpec] = useState<SceneSpec>(() => parseSpec(scene))
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const update = (patch: Record<string, unknown>) =>
    setSpec((current) => ({ ...current, ...patch }) as SceneSpec)

  const save = async () => {
    const checked = validateSceneSpec(spec)
    if (!checked.ok) {
      setError(`${checked.issue.path}: ${checked.issue.message}`)
      return
    }
    setSaving(true)
    setError(null)
    try {
      await onSave(checked.spec)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="scene-editor-backdrop" role="dialog" aria-modal="true">
      <div className="scene-editor">
        <header className="scene-editor-header">
          <div>
            <div className="scene-editor-kicker">场景内容</div>
            <h2>编辑 · {spec.title}</h2>
          </div>
          <button type="button" className="scene-editor-close" onClick={onClose} aria-label="关闭">
            ×
          </button>
        </header>

        <div className="scene-editor-body">
          <section className="scene-editor-grid">
            <TextField label="标题" value={spec.title} onChange={(title) => update({ title })} />
            {'subtitle' in spec ? (
              <TextField
                label="副标题"
                value={spec.subtitle ?? ''}
                onChange={(subtitle) => update({ subtitle })}
              />
            ) : null}
            {spec.template === 'timeline' || spec.template === 'editorial-poster' ? (
              <TextField
                label="徽标"
                value={spec.badge ?? ''}
                onChange={(badge) => update({ badge })}
              />
            ) : null}
            {spec.template === 'editorial-poster' ? (
              <TextField
                label="眉题"
                value={spec.kicker ?? ''}
                onChange={(kicker) => update({ kicker })}
              />
            ) : null}
            {'timelineLabel' in spec ? (
              <TextField
                label="时间轴标题"
                value={spec.timelineLabel ?? ''}
                onChange={(timelineLabel) => update({ timelineLabel })}
              />
            ) : null}
            {'intro' in spec ? (
              <TextAreaField
                label="简介"
                value={spec.intro ?? ''}
                onChange={(intro) => update({ intro })}
              />
            ) : null}
            {spec.template === 'product-mindmap' || spec.template === 'product-poster' ? (
              <TextField
                label="根节点"
                value={spec.root ?? ''}
                onChange={(root) => update({ root })}
              />
            ) : null}
            {spec.template === 'product-poster' ? (
              <TextField
                label="价格"
                value={spec.price ?? ''}
                onChange={(price) => update({ price })}
              />
            ) : null}
            {spec.template === 'product-poster' || spec.template === 'editorial-poster' ? (
              <TextField
                label="主图 URL"
                value={spec.image?.url ?? ''}
                onChange={(url) =>
                  update({
                    image:
                      url.trim() === ''
                        ? undefined
                        : {
                            ...(spec.image?.alt === undefined ? {} : { alt: spec.image.alt }),
                            url,
                          },
                  })
                }
              />
            ) : null}
            {'suitableFor' in spec ? (
              <TextField
                label="适合人群"
                value={spec.suitableFor ?? ''}
                onChange={(suitableFor) => update({ suitableFor })}
              />
            ) : null}
            {'conclusion' in spec ? (
              <TextField
                label="结论"
                value={spec.conclusion ?? ''}
                onChange={(conclusion) => update({ conclusion })}
              />
            ) : null}
            {'note' in spec ? (
              <TextField
                label="备注"
                value={spec.note ?? ''}
                onChange={(note) => update({ note })}
              />
            ) : null}
          </section>

          {spec.template === 'timeline' ? <TimelineFields spec={spec} onChange={setSpec} /> : null}
          {spec.template === 'comparison-table' ? (
            <ComparisonFields spec={spec} onChange={setSpec} />
          ) : null}
          {spec.template === 'product-mindmap' || spec.template === 'product-poster' ? (
            <BranchFields spec={spec} onChange={setSpec} />
          ) : null}
          {spec.template === 'editorial-poster' ? (
            <>
              <VisualDirectionFields spec={spec} onChange={setSpec} />
              <EditorialFields spec={spec} onChange={setSpec} />
            </>
          ) : null}

          {error !== null ? <div className="scene-editor-error">{error}</div> : null}
        </div>

        <footer className="scene-editor-footer">
          <span className="scene-editor-hint">保存后会替换场景子元素并重新布局</span>
          <button type="button" className="scene-editor-cancel" onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="scene-editor-save"
            onClick={() => void save()}
            disabled={saving}
          >
            {saving ? '保存中…' : '保存并重排'}
          </button>
        </footer>
      </div>
    </div>
  )
}

function TimelineFields({
  spec,
  onChange,
}: {
  readonly spec: TimelineSpec
  readonly onChange: (spec: SceneSpec) => void
}) {
  const updateEvent = (index: number, patch: Partial<TimelineSpec['events'][number]>) => {
    const events = spec.events.map((event, eventIndex) =>
      eventIndex === index ? { ...event, ...patch } : event,
    )
    onChange({ ...spec, events })
  }
  return (
    <section className="scene-editor-section">
      <div className="scene-editor-section-head">
        <strong>事件</strong>
        <button
          type="button"
          onClick={() => onChange({ ...spec, events: [...spec.events, { year: '', detail: '' }] })}
        >
          + 添加事件
        </button>
      </div>
      <div className="scene-editor-events">
        {spec.events.map((event, index) => (
          <div className="scene-editor-event" key={`${event.year}-${index}`}>
            <div className="scene-editor-event-head">
              <span>事件 {index + 1}</span>
              <button
                type="button"
                onClick={() =>
                  onChange({ ...spec, events: spec.events.filter((_, i) => i !== index) })
                }
                disabled={spec.events.length <= 2}
              >
                删除
              </button>
            </div>
            <div className="scene-editor-grid">
              <TextField
                label="年份"
                value={event.year}
                onChange={(year) => updateEvent(index, { year })}
              />
              <TextField
                label="事件标题（可选）"
                value={event.title ?? ''}
                onChange={(title) => updateEvent(index, { title })}
              />
            </div>
            <TextAreaField
              label="详情"
              value={event.detail}
              onChange={(detail) => updateEvent(index, { detail })}
            />
          </div>
        ))}
      </div>
      <div className="scene-editor-section-head">
        <strong>亮点</strong>
        <button
          type="button"
          onClick={() => onChange({ ...spec, highlights: [...(spec.highlights ?? []), ''] })}
        >
          + 添加亮点
        </button>
      </div>
      <div className="scene-editor-list">
        {(spec.highlights ?? []).map((highlight, index) => (
          <div className="scene-editor-list-row" key={`highlight-${index}`}>
            <input
              className={inputClass}
              value={highlight}
              onChange={(event) => {
                const highlights = [...(spec.highlights ?? [])]
                highlights[index] = event.target.value
                onChange({ ...spec, highlights })
              }}
            />
            <button
              type="button"
              onClick={() =>
                onChange({
                  ...spec,
                  highlights: (spec.highlights ?? []).filter((_, i) => i !== index),
                })
              }
            >
              删除
            </button>
          </div>
        ))}
      </div>
    </section>
  )
}

function ComparisonFields({
  spec,
  onChange,
}: {
  readonly spec: ComparisonTableSpec
  readonly onChange: (spec: SceneSpec) => void
}) {
  return (
    <section className="scene-editor-section">
      <div className="scene-editor-section-head">
        <strong>表格</strong>
        <button
          type="button"
          onClick={() => onChange({ ...spec, columns: [...spec.columns, '新列'] })}
        >
          + 添加列
        </button>
      </div>
      <div className="scene-editor-table-wrap">
        <table className="scene-editor-table">
          <thead>
            <tr>
              {spec.columns.map((column, index) => (
                <th key={`${column}-${index}`}>
                  <input
                    className={inputClass}
                    value={column}
                    onChange={(event) => {
                      const columns = [...spec.columns]
                      columns[index] = event.target.value
                      onChange({ ...spec, columns })
                    }}
                  />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {spec.rows.map((row, rowIndex) => (
              <tr key={`row-${rowIndex}`}>
                {spec.columns.map((_, columnIndex) => (
                  <td key={`cell-${rowIndex}-${columnIndex}`}>
                    <input
                      className={inputClass}
                      value={row[columnIndex] ?? ''}
                      onChange={(event) => {
                        const rows = spec.rows.map((current, index) =>
                          index === rowIndex
                            ? current.map((cell, cellIndex) =>
                                cellIndex === columnIndex ? event.target.value : cell,
                              )
                            : current,
                        )
                        onChange({ ...spec, rows })
                      }}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <button
        type="button"
        onClick={() => onChange({ ...spec, rows: [...spec.rows, spec.columns.map(() => '')] })}
      >
        + 添加行
      </button>
    </section>
  )
}

function VisualDirectionFields({
  spec,
  onChange,
}: {
  readonly spec: Extract<SceneSpec, { template: 'editorial-poster' }>
  readonly onChange: (spec: SceneSpec) => void
}) {
  const art = spec.artDirection ?? {}
  const patch = (value: NonNullable<typeof spec.artDirection>) => {
    const next: Record<string, string> = { ...art, ...value } as Record<string, string>
    for (const key of Object.keys(next)) {
      if (typeof next[key] === 'string' && next[key].trim() === '') delete next[key]
    }
    onChange({
      ...spec,
      ...(Object.keys(next).length === 0
        ? { artDirection: undefined }
        : { artDirection: next as NonNullable<typeof spec.artDirection> }),
    })
  }
  return (
    <section className="scene-editor-section">
      <div className="scene-editor-section-head">
        <strong>视觉方向</strong>
      </div>
      <div className="scene-editor-grid">
        <TextField
          label="强调色"
          value={art.accent ?? ''}
          onChange={(accent) => patch({ accent })}
        />
        <TextField
          label="背景色"
          value={art.background ?? ''}
          onChange={(background) => patch({ background })}
        />
        <TextField label="主文字色" value={art.text ?? ''} onChange={(text) => patch({ text })} />
        <TextField
          label="辅助文字色"
          value={art.muted ?? ''}
          onChange={(muted) => patch({ muted })}
        />
        <TextField
          label="照片遮罩"
          value={art.overlay ?? ''}
          onChange={(overlay) => patch({ overlay })}
        />
        <label className="scene-editor-field">
          <span>字体</span>
          <select
            className={inputClass}
            value={art.typography ?? 'display'}
            onChange={(event) =>
              patch({
                typography: event.target.value as
                  'display' | 'serif' | 'condensed' | 'sports' | 'cinematic' | 'tech',
              })
            }
          >
            <option value="display">Display / 黑体</option>
            <option value="sports">Sports / 粗黑窄体</option>
            <option value="condensed">Condensed / 窄体</option>
            <option value="cinematic">Cinematic / 电影衬线</option>
            <option value="serif">Serif / 宋体</option>
            <option value="tech">Tech / 电竞斜体</option>
          </select>
        </label>
        <label className="scene-editor-field">
          <span>构图</span>
          <select
            className={inputClass}
            value={art.composition ?? 'left'}
            onChange={(event) =>
              patch({
                composition: event.target.value as 'left' | 'center' | 'right' | 'split' | 'bottom',
              })
            }
          >
            <option value="left">左对齐</option>
            <option value="center">居中</option>
            <option value="right">右对齐</option>
            <option value="split">左文右图</option>
            <option value="bottom">底部标题</option>
          </select>
        </label>
        <label className="scene-editor-field">
          <span>标题质感</span>
          <select
            className={inputClass}
            value={art.titleFill ?? 'solid'}
            onChange={(event) =>
              patch({ titleFill: event.target.value as 'solid' | 'gold' | 'silver' })
            }
          >
            <option value="solid">纯色</option>
            <option value="gold">金色渐变</option>
            <option value="silver">银色渐变</option>
          </select>
        </label>
        <label className="scene-editor-field">
          <span>照片调色</span>
          <select
            className={inputClass}
            value={art.imageTreatment ?? 'none'}
            onChange={(event) =>
              patch({
                imageTreatment: event.target.value as 'none' | 'noir' | 'sepia' | 'cinematic',
              })
            }
          >
            <option value="none">原始</option>
            <option value="cinematic">电影感</option>
            <option value="noir">黑白 noir</option>
            <option value="sepia">暖金 sepia</option>
          </select>
        </label>
      </div>
    </section>
  )
}

function EditorialFields({
  spec,
  onChange,
}: {
  readonly spec: Extract<SceneSpec, { template: 'editorial-poster' }>
  readonly onChange: (spec: SceneSpec) => void
}) {
  return (
    <section className="scene-editor-section">
      <div className="scene-editor-section-head">
        <strong>海报要点</strong>
        <button
          type="button"
          onClick={() => onChange({ ...spec, highlights: [...(spec.highlights ?? []), ''] })}
        >
          + 添加要点
        </button>
      </div>
      <div className="scene-editor-list">
        {(spec.highlights ?? []).map((highlight, index) => (
          <div className="scene-editor-list-row" key={`poster-highlight-${index}`}>
            <input
              className={inputClass}
              value={highlight}
              onChange={(event) => {
                const highlights = [...(spec.highlights ?? [])]
                highlights[index] = event.target.value
                onChange({ ...spec, highlights })
              }}
            />
            <button
              type="button"
              onClick={() =>
                onChange({
                  ...spec,
                  highlights: (spec.highlights ?? []).filter((_, i) => i !== index),
                })
              }
            >
              删除
            </button>
          </div>
        ))}
      </div>
      <div className="scene-editor-section-head">
        <strong>数据</strong>
        <button
          type="button"
          onClick={() =>
            onChange({ ...spec, stats: [...(spec.stats ?? []), { label: '', value: '' }] })
          }
        >
          + 添加数据
        </button>
      </div>
      <div className="scene-editor-list">
        {(spec.stats ?? []).map((item, index) => (
          <div className="scene-editor-list-row" key={`poster-stat-${index}`}>
            <input
              className={inputClass}
              value={item.label}
              placeholder="数据名"
              onChange={(event) => {
                const stats = (spec.stats ?? []).map((current, statIndex) =>
                  statIndex === index ? { ...current, label: event.target.value } : current,
                )
                onChange({ ...spec, stats })
              }}
            />
            <input
              className={inputClass}
              value={item.value}
              placeholder="数据值"
              onChange={(event) => {
                const stats = (spec.stats ?? []).map((current, statIndex) =>
                  statIndex === index ? { ...current, value: event.target.value } : current,
                )
                onChange({ ...spec, stats })
              }}
            />
          </div>
        ))}
      </div>
    </section>
  )
}

function BranchFields({
  spec,
  onChange,
}: {
  readonly spec: ProductMindmapSpec | ProductPosterSpec
  readonly onChange: (spec: SceneSpec) => void
}) {
  return (
    <section className="scene-editor-section">
      <div className="scene-editor-section-head">
        <strong>分支</strong>
        <button
          type="button"
          onClick={() => onChange({ ...spec, branches: [...spec.branches, { label: '' }] })}
        >
          + 添加分支
        </button>
      </div>
      <div className="scene-editor-list">
        {spec.branches.map((branch, index) => (
          <div className="scene-editor-list-row" key={`branch-${index}`}>
            <input
              className={inputClass}
              value={branch.label}
              placeholder="分支标题"
              onChange={(event) => {
                const branches = spec.branches.map((current, branchIndex) =>
                  branchIndex === index ? { ...current, label: event.target.value } : current,
                )
                onChange({ ...spec, branches })
              }}
            />
            <input
              className={inputClass}
              value={branch.detail ?? ''}
              placeholder="说明（可选）"
              onChange={(event) => {
                const branches = spec.branches.map((current, branchIndex) =>
                  branchIndex === index ? { ...current, detail: event.target.value } : current,
                )
                onChange({ ...spec, branches })
              }}
            />
            <button
              type="button"
              onClick={() =>
                onChange({ ...spec, branches: spec.branches.filter((_, i) => i !== index) })
              }
            >
              删除
            </button>
          </div>
        ))}
      </div>
      <div className="scene-editor-section-head">
        <strong>参数</strong>
        <button
          type="button"
          onClick={() => onChange({ ...spec, specs: [...spec.specs, { label: '', value: '' }] })}
        >
          + 添加参数
        </button>
      </div>
      <div className="scene-editor-list">
        {spec.specs.map((item, index) => (
          <div className="scene-editor-list-row" key={`spec-${index}`}>
            <input
              className={inputClass}
              value={item.label}
              placeholder="参数名"
              onChange={(event) => {
                const specs = spec.specs.map((current, specIndex) =>
                  specIndex === index ? { ...current, label: event.target.value } : current,
                )
                onChange({ ...spec, specs })
              }}
            />
            <input
              className={inputClass}
              value={item.value}
              placeholder="参数值"
              onChange={(event) => {
                const specs = spec.specs.map((current, specIndex) =>
                  specIndex === index ? { ...current, value: event.target.value } : current,
                )
                onChange({ ...spec, specs })
              }}
            />
          </div>
        ))}
      </div>
    </section>
  )
}
