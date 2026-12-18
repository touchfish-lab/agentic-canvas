/** 场景内容编辑器:直接修改持久化 SceneSpec,保存后由 reflow_scene 一条事务重排。 */

import { EditorFocusScope } from './ConfirmDialog'
import { useMemo, useState } from 'react'
import type { SceneElement } from '../../shared/element'
import type {
  ComparisonTableSpec,
  MindmapLayoutMode,
  MindmapSpec,
  ProductMindmapSpec,
  SceneSpec,
  TimelineSpec,
} from '../../canvas/layout/types'
import { validateSceneSpec } from '../../canvas/layout/validate'

const SUPPORTED_SCENE_TEMPLATES = new Set([
  'mindmap',
  'product-mindmap',
  'timeline',
  'gantt',
  'comparison-table',
  'sequence',
])

interface SceneEditorProps {
  readonly scene: SceneElement
  readonly onClose: () => void
  readonly onSave: (spec: SceneSpec) => Promise<void>
}

/** 保存会替换全部子元素，旧内容校验失败时不能用默认模板代替。 */
function parseSpec(scene: SceneElement) {
  if (!SUPPORTED_SCENE_TEMPLATES.has(scene.template)) {
    return {
      spec: null,
      retired: true,
      reason: '该场景模板已下线，当前仅支持只读查看，无法通过编辑器保存或重排。',
    }
  }
  const checked = validateSceneSpec(scene.spec)
  if (!checked.ok) {
    return {
      spec: null,
      reason: `场景内容校验失败（${checked.issue.path}）${checked.issue.message}`,
    }
  }
  if (checked.spec.template !== scene.template) {
    return {
      spec: null,
      reason: `场景模板 ${scene.template} 与内容模板 ${checked.spec.template} 不一致。`,
    }
  }
  return { spec: checked.spec }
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
  const saved = useMemo(() => parseSpec(scene), [scene])
  const [draft, setDraft] = useState<{ source: SceneElement; spec: SceneSpec }>()
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  // 协同编辑可能在弹窗打开后更新场景，不能将旧草稿提交到新版本。
  const stale =
    draft &&
    (draft.source.id !== scene.id ||
      (draft.source.spec !== scene.spec &&
        JSON.stringify(draft.source.spec) !== JSON.stringify(scene.spec)))
  const spec = saved.spec && !stale ? (draft?.spec ?? saved.spec) : null
  const setSpec = (next: SceneSpec) => setDraft({ source: scene, spec: next })
  const update = (patch: Record<string, unknown>) => {
    if (spec) setSpec({ ...spec, ...patch } as SceneSpec)
  }

  const save = async () => {
    if (!spec || saving) return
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
    <div
      className="scene-editor-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="场景内容"
      tabIndex={-1}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <EditorFocusScope onClose={onClose} initialFocus=".scene-editor-close">
        <div className="scene-editor">
          <header className="scene-editor-header">
            <div>
              <div className="scene-editor-kicker">场景内容</div>
              <h2>{spec ? `编辑 · ${spec.title}` : `只读查看 · ${scene.title}`}</h2>
            </div>
            <button
              type="button"
              className="scene-editor-close"
              onClick={onClose}
              aria-label="关闭"
            >
              ×
            </button>
          </header>

          <div className="scene-editor-body">
            {!spec ? (
              <div
                className="scene-editor-error"
                role="alert"
                data-testid={saved.retired ? 'scene-editor-retired-notice' : undefined}
              >
                {saved.reason ?? '场景内容已更新，请重新打开编辑器。'}
              </div>
            ) : (
              <>
                <section className="scene-editor-grid">
                  <TextField
                    label="标题"
                    value={spec.title}
                    onChange={(title) => update({ title })}
                  />
                  {'subtitle' in spec ? (
                    <TextField
                      label="副标题"
                      value={spec.subtitle ?? ''}
                      onChange={(subtitle) => update({ subtitle })}
                    />
                  ) : null}
                  {spec.template === 'timeline' ? (
                    <TextField
                      label="徽标"
                      value={spec.badge ?? ''}
                      onChange={(badge) => update({ badge })}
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
                  {spec.template === 'mindmap' || spec.template === 'product-mindmap' ? (
                    <TextField
                      label="根节点"
                      value={spec.root ?? ''}
                      onChange={(root) => update({ root })}
                    />
                  ) : null}
                  {spec.template === 'mindmap' ? (
                    <label className="scene-editor-field">
                      <span>布局方向</span>
                      <select
                        className={inputClass}
                        value={spec.layout ?? 'balanced'}
                        onChange={(event) =>
                          update({ layout: event.target.value as MindmapLayoutMode })
                        }
                      >
                        <option value="balanced">左右双翼放射</option>
                        <option value="right">向右层级展开</option>
                        <option value="tree">组织架构</option>
                        <option value="fishbone">鱼骨归因</option>
                      </select>
                    </label>
                  ) : null}
                  {'suitableFor' in spec ? (
                    <TextField
                      label="适合人群"
                      value={spec.suitableFor ?? ''}
                      onChange={(suitableFor) => update({ suitableFor })}
                    />
                  ) : null}
                  {'conclusion' in spec ? (
                    <TextAreaField
                      label="结论"
                      value={spec.conclusion ?? ''}
                      onChange={(conclusion) => update({ conclusion })}
                    />
                  ) : null}
                  {'note' in spec ? (
                    <TextAreaField
                      label="备注"
                      value={spec.note ?? ''}
                      onChange={(note) => update({ note })}
                    />
                  ) : null}
                </section>

                {spec.template === 'timeline' ? (
                  <TimelineFields spec={spec} onChange={setSpec} />
                ) : null}
                {spec.template === 'comparison-table' ? (
                  <ComparisonFields spec={spec} onChange={setSpec} />
                ) : null}
                {spec.template === 'gantt' ? (
                  <section className="scene-editor-section">
                    <TextField
                      label="计划总周数"
                      value={String(spec.weeks)}
                      onChange={(value) => update({ weeks: Number(value) })}
                    />
                    {spec.lanes.map((lane, index) => (
                      <div className="scene-editor-event" key={index}>
                        <strong>{lane.label}</strong>
                        {lane.tasks.map((task, t) => {
                          const revise = (patch: Partial<typeof task>) => {
                            const tasks = lane.tasks.map((item, i) =>
                              i === t ? { ...item, ...patch } : item,
                            )
                            update({
                              lanes: spec.lanes.map((item, i) =>
                                i === index ? { ...item, tasks } : item,
                              ),
                            })
                          }
                          return (
                            <div key={t} className="scene-editor-list-row">
                              <TextField
                                label={task.milestone ? '里程碑' : '任务'}
                                value={task.label}
                                onChange={(label) => revise({ label })}
                              />
                              <TextField
                                label="开始周"
                                value={String(task.start)}
                                onChange={(v) => revise({ start: Number(v) })}
                              />
                              <TextField
                                label="结束周"
                                value={String(task.end)}
                                onChange={(v) => revise({ end: Number(v) })}
                              />
                            </div>
                          )
                        })}
                      </div>
                    ))}
                  </section>
                ) : null}
                {spec.template === 'sequence' ? (
                  <section className="scene-editor-section">
                    <strong>时序消息</strong>
                    {spec.messages.map((step, index) => (
                      <TextField
                        key={index}
                        label={String(index + 1) + '. ' + step.from + ' → ' + step.to}
                        value={step.text}
                        onChange={(text) => {
                          const messages = [...spec.messages]
                          messages[index] = { ...step, text }
                          setSpec({ ...spec, messages })
                        }}
                      />
                    ))}
                  </section>
                ) : null}
                {spec.template === 'mindmap' ? (
                  <MindmapFields spec={spec} onChange={setSpec} />
                ) : null}
                {spec.template === 'product-mindmap' ? (
                  <BranchFields spec={spec} onChange={setSpec} />
                ) : null}

                {error !== null ? <div className="scene-editor-error">{error}</div> : null}
              </>
            )}
          </div>

          <footer className="scene-editor-footer">
            {!spec ? (
              <button type="button" className="scene-editor-cancel" onClick={onClose}>
                关闭
              </button>
            ) : (
              <>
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
              </>
            )}
          </footer>
        </div>
      </EditorFocusScope>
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
            <TextField
              label="所属阶段（可选）"
              value={event.phase ?? ''}
              onChange={(phase) => updateEvent(index, { phase })}
            />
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

function MindmapFields({
  spec,
  onChange,
}: {
  readonly spec: MindmapSpec
  readonly onChange: (spec: SceneSpec) => void
}) {
  return (
    <section className="scene-editor-section">
      <div className="scene-editor-section-head">
        <strong>一级分支</strong>
        <button
          type="button"
          onClick={() => onChange({ ...spec, branches: [...spec.branches, { label: '' }] })}
        >
          + 添加分支
        </button>
      </div>
      <div className="scene-editor-events">
        {spec.branches.map((branch, index) => (
          <div className="scene-editor-event" key={`mindmap-branch-${index}`}>
            <div className="scene-editor-event-head">
              <span>分支 {index + 1}</span>
              <button
                type="button"
                onClick={() =>
                  onChange({ ...spec, branches: spec.branches.filter((_, i) => i !== index) })
                }
                disabled={spec.branches.length <= 2}
              >
                删除
              </button>
            </div>
            <div className="scene-editor-list-row">
              <input
                className={inputClass}
                value={branch.label}
                placeholder="分支名称"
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
                placeholder="简短说明（可选）"
                onChange={(event) => {
                  const detail = event.target.value
                  const branches = spec.branches.map((current, branchIndex) => {
                    if (branchIndex !== index) return current
                    const next = { ...current }
                    if (detail === '') {
                      delete (next as { detail?: string }).detail
                    } else {
                      ;(next as { detail?: string }).detail = detail
                    }
                    return next
                  })
                  onChange({ ...spec, branches })
                }}
              />
            </div>
            <div className="scene-editor-section-head">
              <span>子节点</span>
              <button
                type="button"
                onClick={() => {
                  const branches = spec.branches.map((current, branchIndex) =>
                    branchIndex === index
                      ? { ...current, children: [...(current.children ?? []), { label: '' }] }
                      : current,
                  )
                  onChange({ ...spec, branches })
                }}
              >
                + 添加子节点
              </button>
            </div>
            {(branch.children ?? []).length > 0 ? (
              <div className="scene-editor-list">
                {(branch.children ?? []).map((child, childIndex) => (
                  <div className="scene-editor-list-row" key={`child-${index}-${childIndex}`}>
                    <input
                      className={inputClass}
                      value={child.label}
                      placeholder="子节点名称"
                      onChange={(event) => {
                        const branches = spec.branches.map((current, branchIndex) => {
                          if (branchIndex !== index) return current
                          const children = (current.children ?? []).map((c, ci) =>
                            ci === childIndex ? { ...c, label: event.target.value } : c,
                          )
                          return { ...current, children }
                        })
                        onChange({ ...spec, branches })
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const branches = spec.branches.map((current, branchIndex) => {
                          if (branchIndex !== index) return current
                          const remaining = (current.children ?? []).filter(
                            (_, ci) => ci !== childIndex,
                          )
                          const next = { ...current }
                          if (remaining.length === 0) {
                            delete (next as { children?: typeof remaining }).children
                          } else {
                            ;(next as { children?: typeof remaining }).children = remaining
                          }
                          return next
                        })
                        onChange({ ...spec, branches })
                      }}
                    >
                      删除
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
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
  readonly spec: ProductMindmapSpec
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
