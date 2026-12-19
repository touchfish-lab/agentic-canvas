/** SceneSpec 与布局结果校验:内容失败/布局失败都在写入 store 前拒绝。 */

import { normalizeLabel } from './measure'
import type { CanvasElement } from '../../shared/element'
import { computeBoundingBox } from '../../shared/geometry'
import type {
  ComparisonTableSpec,
  MindmapLayoutMode,
  MindmapNode,
  MindmapSpec,
  ProductMindmapSpec,
  SceneLayout,
  EditorialArtDirection,
  EditorialPosterSpec,
  SceneSpec,
  SequenceMessage,
  TimelineSpec,
  GanttSpec,
} from './types'

export interface SceneValidationIssue {
  /** 仅总预算校验失败时提供，不含根节点。 */
  readonly mindmapOverflow?: { readonly title: string; readonly count: number }
  readonly path: string
  readonly message: string
}

export type SceneSpecValidation =
  | { readonly ok: true; readonly spec: SceneSpec }
  | { readonly ok: false; readonly issue: SceneValidationIssue }

export type SceneLayoutValidation =
  { readonly ok: true } | { readonly ok: false; readonly issue: SceneValidationIssue }

function nonEmpty(
  value: unknown,
  path: string,
  label: string,
  max = 120,
): SceneValidationIssue | string {
  if (typeof value !== 'string' || value.trim() === '') {
    return { path, message: `${label}不能为空` }
  }
  const normalized = normalizeLabel(value).trim()
  if (!normalized) return { path, message: label + '不能为空' }
  if (normalized.length > max) {
    return { path, message: `${label}不能超过 ${max} 个字符` }
  }
  return normalized
}

function isIssue(value: unknown): value is SceneValidationIssue {
  return typeof value === 'object' && value !== null && 'message' in value
}

/** timeline:事件数、年份、详情、亮点与参数一次校验。 */
function validateTimeline(raw: Record<string, unknown>): SceneSpecValidation {
  const title = nonEmpty(raw.title, '/title', '标题', 80)
  if (isIssue(title)) return { ok: false, issue: title }
  const subtitle =
    raw.subtitle === undefined || raw.subtitle === ''
      ? undefined
      : nonEmpty(raw.subtitle, '/subtitle', '副标题', 100)
  if (isIssue(subtitle)) return { ok: false, issue: subtitle }
  const badge =
    raw.badge === undefined || raw.badge === ''
      ? undefined
      : nonEmpty(raw.badge, '/badge', '徽标', 32)
  if (isIssue(badge)) return { ok: false, issue: badge }
  const timelineLabel =
    raw.timelineLabel === undefined || raw.timelineLabel === ''
      ? undefined
      : nonEmpty(raw.timelineLabel, '/timelineLabel', '时间轴标题', 30)
  if (isIssue(timelineLabel)) return { ok: false, issue: timelineLabel }
  const intro =
    raw.intro === undefined || raw.intro === ''
      ? undefined
      : nonEmpty(raw.intro, '/intro', '简介', 240)
  if (isIssue(intro)) return { ok: false, issue: intro }
  const suitableFor =
    raw.suitableFor === undefined || raw.suitableFor === ''
      ? undefined
      : nonEmpty(raw.suitableFor, '/suitableFor', '适合人群', 100)
  if (isIssue(suitableFor)) return { ok: false, issue: suitableFor }
  const conclusion =
    raw.conclusion === undefined || raw.conclusion === ''
      ? undefined
      : nonEmpty(raw.conclusion, '/conclusion', '结论', 120)
  if (isIssue(conclusion)) return { ok: false, issue: conclusion }
  const note =
    raw.note === undefined || raw.note === '' ? undefined : nonEmpty(raw.note, '/note', '备注', 160)
  if (isIssue(note)) return { ok: false, issue: note }

  const events = raw.events
  if (!Array.isArray(events) || events.length < 2 || events.length > 24) {
    return { ok: false, issue: { path: '/events', message: 'events 必须是 2 到 24 项数组' } }
  }
  const parsedEvents: TimelineSpec['events'][number][] = []
  for (let index = 0; index < events.length; index += 1) {
    const item = events[index]
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      return { ok: false, issue: { path: `/events/${index}`, message: '事件必须是对象' } }
    }
    const event = item as Record<string, unknown>
    const year = nonEmpty(event.year, `/events/${index}/year`, '年份', 12)
    if (isIssue(year)) return { ok: false, issue: year }
    const detail = nonEmpty(event.detail, `/events/${index}/detail`, '事件详情', 180)
    if (isIssue(detail)) return { ok: false, issue: detail }
    const eventTitle =
      event.title === undefined || event.title === ''
        ? undefined
        : nonEmpty(event.title, `/events/${index}/title`, '事件标题', 40)
    if (isIssue(eventTitle)) return { ok: false, issue: eventTitle }
    const phase =
      event.phase === undefined || event.phase === ''
        ? undefined
        : nonEmpty(event.phase, '/events/' + index + '/phase', '阶段', 40)
    if (isIssue(phase)) return { ok: false, issue: phase }
    parsedEvents.push({
      ...(phase ? { phase } : {}),
      year,
      detail,
      ...(eventTitle === undefined ? {} : { title: eventTitle }),
    })
  }

  let highlights: string[] | undefined
  if (raw.highlights !== undefined) {
    if (!Array.isArray(raw.highlights) || raw.highlights.length > 4) {
      return { ok: false, issue: { path: '/highlights', message: 'highlights 最多 4 项' } }
    }
    highlights = []
    for (let index = 0; index < raw.highlights.length; index += 1) {
      const item = nonEmpty(raw.highlights[index], `/highlights/${index}`, '亮点', 100)
      if (isIssue(item)) return { ok: false, issue: item }
      highlights.push(item)
    }
  }

  let specs: { label: string; value: string }[] | undefined
  if (raw.specs !== undefined) {
    if (!Array.isArray(raw.specs) || raw.specs.length > 4) {
      return { ok: false, issue: { path: '/specs', message: 'specs 最多 4 项' } }
    }
    specs = []
    for (let index = 0; index < raw.specs.length; index += 1) {
      const item = raw.specs[index]
      if (typeof item !== 'object' || item === null || Array.isArray(item)) {
        return { ok: false, issue: { path: `/specs/${index}`, message: '参数项必须是对象' } }
      }
      const record = item as Record<string, unknown>
      const label = nonEmpty(record.label, `/specs/${index}/label`, '参数名', 30)
      if (isIssue(label)) return { ok: false, issue: label }
      const value = nonEmpty(record.value, `/specs/${index}/value`, '参数值', 60)
      if (isIssue(value)) return { ok: false, issue: value }
      if (/^(待确认|待核实|待补充|未知|暂无|需确认|n\/a|—|-)$/i.test(value)) {
        return {
          ok: false,
          issue: {
            path: `/specs/${index}/value`,
            message: '参数值不能是待确认/未知等占位符,请先获取资料',
          },
        }
      }
      specs.push({ label, value })
    }
  }

  let image: { url: string; alt?: string } | undefined
  if (raw.image !== undefined) {
    if (typeof raw.image !== 'object' || raw.image === null || Array.isArray(raw.image)) {
      return { ok: false, issue: { path: '/image', message: 'image 必须是对象' } }
    }
    const rawImage = raw.image as Record<string, unknown>
    if (
      typeof rawImage.url !== 'string' ||
      !/^(https?:\/\/|data:image\/|\/api\/generated\/)/.test(rawImage.url)
    ) {
      return {
        ok: false,
        issue: {
          path: '/image/url',
          message: 'image.url 必须是 http(s)、data:image 或 /api/generated/ URL',
        },
      }
    }
    const alt =
      rawImage.alt === undefined ? undefined : nonEmpty(rawImage.alt, '/image/alt', '图片说明', 120)
    if (isIssue(alt)) return { ok: false, issue: alt }
    image = { url: rawImage.url, ...(alt === undefined ? {} : { alt }) }
  }
  const spec: TimelineSpec = {
    template: 'timeline',
    title,
    ...(image === undefined ? {} : { image }),
    ...(subtitle === undefined ? {} : { subtitle }),
    ...(badge === undefined ? {} : { badge }),
    ...(timelineLabel === undefined ? {} : { timelineLabel }),
    ...(intro === undefined ? {} : { intro }),
    events: parsedEvents,
    ...(highlights === undefined ? {} : { highlights }),
    ...(specs === undefined ? {} : { specs }),
    ...(suitableFor === undefined ? {} : { suitableFor }),
    ...(conclusion === undefined ? {} : { conclusion }),
    ...(note === undefined ? {} : { note }),
  }
  return { ok: true, spec }
}

/** editorial-poster:全幅编辑海报,标题/导语/照片/要点/数据/落款。 */
function validateEditorialPoster(raw: Record<string, unknown>): SceneSpecValidation {
  const title = nonEmpty(raw.title, '/title', '标题', 80)
  if (isIssue(title)) return { ok: false, issue: title }
  const optionalText = (
    key: string,
    label: string,
    max: number,
  ): string | undefined | SceneValidationIssue => {
    const value = raw[key]
    if (value === undefined || value === '') return undefined
    return nonEmpty(value, `/${key}`, label, max)
  }
  const kicker = optionalText('kicker', '眉题', 60)
  if (isIssue(kicker)) return { ok: false, issue: kicker }
  const subtitle = optionalText('subtitle', '副标题', 120)
  if (isIssue(subtitle)) return { ok: false, issue: subtitle }
  const badge = optionalText('badge', '徽标', 40)
  if (isIssue(badge)) return { ok: false, issue: badge }
  const intro = optionalText('intro', '简介', 280)
  if (isIssue(intro)) return { ok: false, issue: intro }
  const footer = optionalText('footer', '落款/来源', 120)
  if (isIssue(footer)) return { ok: false, issue: footer }

  let image: { url: string; alt?: string } | undefined
  if (raw.image !== undefined) {
    if (typeof raw.image !== 'object' || raw.image === null || Array.isArray(raw.image)) {
      return { ok: false, issue: { path: '/image', message: 'image 必须是对象' } }
    }
    const rawImage = raw.image as Record<string, unknown>
    if (
      typeof rawImage.url !== 'string' ||
      !/^(https?:\/\/|data:image\/|\/api\/generated\/)/.test(rawImage.url)
    ) {
      return {
        ok: false,
        issue: {
          path: '/image/url',
          message: 'image.url 必须是 http(s)、data:image 或 /api/generated/ URL',
        },
      }
    }
    const alt =
      rawImage.alt === undefined ? undefined : nonEmpty(rawImage.alt, '/image/alt', '图片说明', 120)
    if (isIssue(alt)) return { ok: false, issue: alt }
    image = {
      url: rawImage.url,
      ...(alt === undefined ? {} : { alt }),
    }
  }

  let highlights: string[] | undefined
  if (raw.highlights !== undefined) {
    if (!Array.isArray(raw.highlights) || raw.highlights.length > 4) {
      return { ok: false, issue: { path: '/highlights', message: 'highlights 最多 4 项' } }
    }
    highlights = []
    for (let index = 0; index < raw.highlights.length; index += 1) {
      const item = nonEmpty(raw.highlights[index], `/highlights/${index}`, '要点', 120)
      if (isIssue(item)) return { ok: false, issue: item }
      highlights.push(item)
    }
  }

  let stats: { label: string; value: string }[] | undefined
  if (raw.stats !== undefined) {
    if (!Array.isArray(raw.stats) || raw.stats.length > 4) {
      return { ok: false, issue: { path: '/stats', message: 'stats 最多 4 项' } }
    }
    stats = []
    for (let index = 0; index < raw.stats.length; index += 1) {
      const item = raw.stats[index]
      if (typeof item !== 'object' || item === null || Array.isArray(item)) {
        return { ok: false, issue: { path: `/stats/${index}`, message: '数据项必须是对象' } }
      }
      const record = item as Record<string, unknown>
      const label = nonEmpty(record.label, `/stats/${index}/label`, '数据名', 24)
      if (isIssue(label)) return { ok: false, issue: label }
      const value = nonEmpty(record.value, `/stats/${index}/value`, '数据值', 50)
      if (isIssue(value)) return { ok: false, issue: value }
      if (/^(待确认|待核实|待补充|未知|暂无|需确认|n\/a|—|-)$/i.test(value.trim())) {
        return {
          ok: false,
          issue: { path: `/stats/${index}/value`, message: '数据值不能是占位符' },
        }
      }
      stats.push({ label, value })
    }
  }

  let artDirection: EditorialArtDirection | undefined
  if (raw.artDirection !== undefined) {
    if (
      typeof raw.artDirection !== 'object' ||
      raw.artDirection === null ||
      Array.isArray(raw.artDirection)
    ) {
      return { ok: false, issue: { path: '/artDirection', message: 'artDirection 必须是对象' } }
    }
    const rawArt = raw.artDirection as Record<string, unknown>
    const color = (key: string): string | undefined | SceneValidationIssue => {
      const value = rawArt[key]
      if (value === undefined) return undefined
      if (typeof value !== 'string' || !/^(#[0-9a-f]{3,8}|rgba?\([^)]*\))$/i.test(value.trim())) {
        return { path: `/artDirection/${key}`, message: `${key} 必须是 hex 或 rgba 颜色` }
      }
      return value.trim()
    }
    const accent = color('accent')
    if (isIssue(accent)) return { ok: false, issue: accent }
    const background = color('background')
    if (isIssue(background)) return { ok: false, issue: background }
    const text = color('text')
    if (isIssue(text)) return { ok: false, issue: text }
    const muted = color('muted')
    if (isIssue(muted)) return { ok: false, issue: muted }
    const overlay = color('overlay')
    if (isIssue(overlay)) return { ok: false, issue: overlay }
    const typography = rawArt.typography
    if (
      typography !== undefined &&
      typography !== 'display' &&
      typography !== 'serif' &&
      typography !== 'condensed' &&
      typography !== 'sports' &&
      typography !== 'cinematic' &&
      typography !== 'tech'
    ) {
      return {
        ok: false,
        issue: {
          path: '/artDirection/typography',
          message: 'typography 必须是 display/serif/condensed/sports/cinematic/tech',
        },
      }
    }
    const imageTreatment = rawArt.imageTreatment
    if (
      imageTreatment !== undefined &&
      imageTreatment !== 'none' &&
      imageTreatment !== 'noir' &&
      imageTreatment !== 'sepia' &&
      imageTreatment !== 'cinematic'
    ) {
      return {
        ok: false,
        issue: {
          path: '/artDirection/imageTreatment',
          message: 'imageTreatment 必须是 none/noir/sepia/cinematic',
        },
      }
    }
    const composition = rawArt.composition
    if (
      composition !== undefined &&
      composition !== 'left' &&
      composition !== 'center' &&
      composition !== 'right' &&
      composition !== 'split' &&
      composition !== 'bottom'
    ) {
      return {
        ok: false,
        issue: {
          path: '/artDirection/composition',
          message: 'composition 必须是 left/center/right/split/bottom',
        },
      }
    }
    const titleFill = rawArt.titleFill
    if (
      titleFill !== undefined &&
      titleFill !== 'solid' &&
      titleFill !== 'gold' &&
      titleFill !== 'silver'
    ) {
      return {
        ok: false,
        issue: { path: '/artDirection/titleFill', message: 'titleFill 必须是 solid/gold/silver' },
      }
    }
    artDirection = {
      ...(accent === undefined ? {} : { accent }),
      ...(background === undefined ? {} : { background }),
      ...(text === undefined ? {} : { text }),
      ...(muted === undefined ? {} : { muted }),
      ...(overlay === undefined ? {} : { overlay }),
      ...(typography === undefined ? {} : { typography }),
      ...(imageTreatment === undefined ? {} : { imageTreatment }),
      ...(composition === undefined ? {} : { composition }),
      ...(titleFill === undefined ? {} : { titleFill }),
    }
  }

  const spec: EditorialPosterSpec = {
    template: 'editorial-poster',
    title,
    ...(artDirection === undefined ? {} : { artDirection }),
    ...(kicker === undefined ? {} : { kicker }),
    ...(subtitle === undefined ? {} : { subtitle }),
    ...(badge === undefined ? {} : { badge }),
    ...(intro === undefined ? {} : { intro }),
    ...(image === undefined ? {} : { image }),
    ...(highlights === undefined ? {} : { highlights }),
    ...(stats === undefined ? {} : { stats }),
    ...(footer === undefined ? {} : { footer }),
  }
  return { ok: true, spec }
}

/** comparison-table:列数/行数/每行单元格数与内容一次校验。 */
function validateComparisonTable(raw: Record<string, unknown>): SceneSpecValidation {
  const title = nonEmpty(raw.title, '/title', '标题', 80)
  if (isIssue(title)) return { ok: false, issue: title }
  const subtitle =
    raw.subtitle === undefined || raw.subtitle === ''
      ? undefined
      : nonEmpty(raw.subtitle, '/subtitle', '副标题', 100)
  if (isIssue(subtitle)) return { ok: false, issue: subtitle }
  const note =
    raw.note === undefined || raw.note === '' ? undefined : nonEmpty(raw.note, '/note', '备注', 160)
  if (isIssue(note)) return { ok: false, issue: note }
  const columns = raw.columns
  if (!Array.isArray(columns) || columns.length < 2 || columns.length > 7) {
    return { ok: false, issue: { path: '/columns', message: 'columns 必须是 2 到 7 项数组' } }
  }
  const parsedColumns: string[] = []
  for (let index = 0; index < columns.length; index += 1) {
    const label = nonEmpty(columns[index], `/columns/${index}`, '列名', 24)
    if (isIssue(label)) return { ok: false, issue: label }
    parsedColumns.push(label)
  }
  const rows = raw.rows
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 12) {
    return { ok: false, issue: { path: '/rows', message: 'rows 必须是 1 到 12 项数组' } }
  }
  const parsedRows: string[][] = []
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    const row = rows[rowIndex]
    if (!Array.isArray(row) || row.length !== parsedColumns.length) {
      return {
        ok: false,
        issue: {
          path: `/rows/${rowIndex}`,
          message: `第 ${rowIndex + 1} 行单元格数必须等于 columns 数 ${parsedColumns.length}`,
        },
      }
    }
    const parsedCells: string[] = []
    for (let cellIndex = 0; cellIndex < row.length; cellIndex += 1) {
      const cell = nonEmpty(row[cellIndex], `/rows/${rowIndex}/${cellIndex}`, '单元格', 120)
      if (isIssue(cell)) return { ok: false, issue: cell }
      parsedCells.push(cell)
    }
    parsedRows.push(parsedCells)
  }
  const spec: ComparisonTableSpec = {
    template: 'comparison-table',
    title,
    ...(subtitle === undefined ? {} : { subtitle }),
    columns: parsedColumns,
    rows: parsedRows,
    ...(note === undefined ? {} : { note }),
  }
  return { ok: true, spec }
}

interface MindmapBudget {
  count: number
  overflow?: string
}

/** 分支约束也用于工具声明。 */
export { MAX_MINDMAP_CHILDREN }
export const MAX_PRODUCT_BRANCHES = 8
export const MAX_MINDMAP_BRANCHES = 10
const MAX_MINDMAP_DEPTH = 3
const MAX_MINDMAP_CHILDREN = 6
export const MAX_MINDMAP_TOTAL_NODES = 48

function validateMindmapNodes(
  rawList: unknown,
  basePath: string,
  depth: number,
  counter: MindmapBudget,
  minCount: number,
  maxCount: number,
): SceneValidationIssue | MindmapNode[] {
  if (!Array.isArray(rawList) || rawList.length < minCount || rawList.length > maxCount) {
    return {
      path: basePath,
      message:
        minCount > 0
          ? `branches 必须是 ${minCount} 到 ${maxCount} 项数组`
          : `children 最多包含 ${maxCount} 项`,
    }
  }
  const parsed: MindmapNode[] = []
  const siblingLabels = new Set<string>()
  for (let index = 0; index < rawList.length; index += 1) {
    const item = rawList[index]
    const itemPath = `${basePath}/${index}`
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      return { path: itemPath, message: '分支节点必须是对象' }
    }
    const record = item as Record<string, unknown>
    const label = nonEmpty(record.label, `${itemPath}/label`, '分支名称', 40)
    if (isIssue(label)) return label
    if (siblingLabels.has(label)) {
      return { path: `${itemPath}/label`, message: `同层分支名称 '${label}' 重复` }
    }
    if (counter.count === MAX_MINDMAP_TOTAL_NODES) counter.overflow = itemPath
    siblingLabels.add(label)
    counter.count += 1
    let detail: string | undefined
    if (record.detail !== undefined && record.detail !== '') {
      const parsedDetail = nonEmpty(record.detail, `${itemPath}/detail`, '分支说明', 120)
      if (isIssue(parsedDetail)) return parsedDetail
      detail = parsedDetail
    }

    let children: MindmapNode[] | undefined
    if (record.children !== undefined) {
      if (!Array.isArray(record.children)) {
        return { path: `${itemPath}/children`, message: 'children 必须是数组' }
      }
      if (record.children.length > 0) {
        if (depth >= MAX_MINDMAP_DEPTH) {
          return {
            path: `${itemPath}/children`,
            message: `思维导图最多支持 ${MAX_MINDMAP_DEPTH} 级分支`,
          }
        }
        const parsedChildren = validateMindmapNodes(
          record.children,
          `${itemPath}/children`,
          depth + 1,
          counter,
          0,
          MAX_MINDMAP_CHILDREN,
        )
        if (isIssue(parsedChildren)) return parsedChildren
        children = parsedChildren
      }
    }
    if (record.highlight !== undefined && typeof record.highlight !== 'boolean') {
      return { path: `${itemPath}/highlight`, message: 'highlight 必须是布尔值' }
    }

    parsed.push({
      label,
      ...(detail === undefined ? {} : { detail }),
      ...(children === undefined ? {} : { children }),
      ...(record.highlight === undefined ? {} : { highlight: record.highlight }),
    })
  }
  return parsed
}

/** mindmap:通用多层级思维导图校验（不强制 specs 参数卡）。 */
function validateMindmap(
  raw: Record<string, unknown>,
  counter: MindmapBudget,
): SceneSpecValidation {
  const title = nonEmpty(raw.title, '/title', '标题', 80)
  if (isIssue(title)) return { ok: false, issue: title }
  const subtitle =
    raw.subtitle === undefined || raw.subtitle === ''
      ? undefined
      : nonEmpty(raw.subtitle, '/subtitle', '副标题', 100)
  if (isIssue(subtitle)) return { ok: false, issue: subtitle }
  const root =
    raw.root === undefined || raw.root === ''
      ? title.slice(0, 40)
      : nonEmpty(raw.root, '/root', '根节点', 40)
  if (isIssue(root)) return { ok: false, issue: root }

  let layout: MindmapLayoutMode | undefined
  if (raw.layout !== undefined && raw.layout !== '') {
    if (
      typeof raw.layout !== 'string' ||
      !['balanced', 'right', 'fishbone', 'tree'].includes(raw.layout)
    ) {
      return {
        ok: false,
        issue: {
          path: '/layout',
          message: "layout 只支持 'balanced'、'right'、'fishbone' 或 'tree'",
        },
      }
    }
    layout = raw.layout as MindmapLayoutMode
  }

  const branches = validateMindmapNodes(
    raw.branches,
    '/branches',
    1,
    counter,
    2,
    MAX_MINDMAP_BRANCHES,
  )
  if (isIssue(branches)) return { ok: false, issue: branches }

  const requestedNodes = counter.count
  if (requestedNodes > MAX_MINDMAP_TOTAL_NODES) {
    return {
      ok: false,
      issue: {
        path: '/branches',
        mindmapOverflow: { title, count: requestedNodes },
        message: `当前请求 ${requestedNodes} 个分支节点，超过 mindmap 的 ${MAX_MINDMAP_TOTAL_NODES} 个上限。当前未写入画布。请先询问用户是否精简至少 ${requestedNodes - MAX_MINDMAP_TOTAL_NODES} 个分支节点。不要重复提交原参数。`,
      },
    }
  }

  const spec: MindmapSpec = {
    template: 'mindmap',
    title,
    root,
    ...(subtitle === undefined ? {} : { subtitle }),
    ...(layout === undefined ? {} : { layout }),
    branches,
  }
  return { ok: true, spec }
}

function validateGantt(raw: Record<string, unknown>): SceneSpecValidation {
  const title = nonEmpty(raw.title, '/title', '标题', 80)
  if (isIssue(title)) return { ok: false, issue: title }
  const subtitle =
    raw.subtitle === undefined || raw.subtitle === ''
      ? undefined
      : nonEmpty(raw.subtitle, '/subtitle', '副标题', 120)
  if (isIssue(subtitle)) return { ok: false, issue: subtitle }
  if (!Number.isInteger(raw.weeks) || Number(raw.weeks) < 1 || Number(raw.weeks) > 24) {
    return { ok: false, issue: { path: '/weeks', message: 'weeks 必须是 1 到 24 的整数' } }
  }
  if (!Array.isArray(raw.lanes) || raw.lanes.length < 1 || raw.lanes.length > 12) {
    return { ok: false, issue: { path: '/lanes', message: 'lanes 必须是 1 到 12 项数组' } }
  }
  const lanes: GanttSpec['lanes'][number][] = []
  let taskCount = 0
  for (let laneIndex = 0; laneIndex < raw.lanes.length; laneIndex += 1) {
    const lane = raw.lanes[laneIndex]
    if (typeof lane !== 'object' || lane === null || Array.isArray(lane)) {
      return { ok: false, issue: { path: `/lanes/${laneIndex}`, message: '泳道必须是对象' } }
    }
    const record = lane as Record<string, unknown>
    const label = nonEmpty(record.label, `/lanes/${laneIndex}/label`, '泳道名称', 40)
    if (isIssue(label)) return { ok: false, issue: label }
    if (!Array.isArray(record.tasks) || record.tasks.length < 1 || record.tasks.length > 24) {
      return {
        ok: false,
        issue: { path: `/lanes/${laneIndex}/tasks`, message: '每条泳道须有 1 到 24 个任务' },
      }
    }
    const tasks: GanttSpec['lanes'][number]['tasks'][number][] = []
    for (let taskIndex = 0; taskIndex < record.tasks.length; taskIndex += 1) {
      const task = record.tasks[taskIndex]
      const path = `/lanes/${laneIndex}/tasks/${taskIndex}`
      if (typeof task !== 'object' || task === null || Array.isArray(task)) {
        return { ok: false, issue: { path, message: '任务必须是对象' } }
      }
      const item = task as Record<string, unknown>
      const taskLabel = nonEmpty(item.label, `${path}/label`, '任务名称', 80)
      if (isIssue(taskLabel)) return { ok: false, issue: taskLabel }
      if (
        !Number.isInteger(item.start) ||
        !Number.isInteger(item.end) ||
        Number(item.start) < 1 ||
        Number(item.end) < Number(item.start) ||
        Number(item.end) > Number(raw.weeks)
      ) {
        return {
          ok: false,
          issue: { path, message: '任务 start/end 必须是范围内的有效周次，且 start 不得大于 end' },
        }
      }
      if (item.milestone !== undefined && typeof item.milestone !== 'boolean') {
        return {
          ok: false,
          issue: { path: `${path}/milestone`, message: 'milestone 必须是布尔值' },
        }
      }
      tasks.push({
        label: taskLabel,
        start: Number(item.start),
        end: Number(item.end),
        ...(item.milestone === true ? { milestone: true } : {}),
      })
      taskCount += 1
    }
    lanes.push({ label, tasks })
  }
  if (taskCount > 96) {
    return { ok: false, issue: { path: '/lanes', message: '甘特图总任务数不能超过 96 项' } }
  }
  return {
    ok: true,
    spec: {
      template: 'gantt',
      title,
      weeks: Number(raw.weeks),
      lanes,
      ...(subtitle ? { subtitle } : {}),
    },
  }
}

/** 模型可能在引言后的第二条消息才开始编号。保留版本号、小数和正文中的普通数字。 */
function sequenceText(value: unknown, step: number): unknown {
  if (typeof value !== 'string') return value
  const text = value.trim()
  const prefix = /^(?:(\d{1,2})(?:[.．](?!\d)|[、)）])|([①-⑳㉑-㉟㊱-㊵]))\s*/u.exec(text)
  if (!prefix) return text
  const number = Number(prefix[1] ?? prefix[2].normalize('NFKC'))
  const body = text.slice(prefix[0].length)
  // 错位的连续编号有时在末条合并两步，仅移除紧跟前一序号的列表标记。
  if (number + 1 === step) {
    return body.replace(/\s+(\d{1,2})[.．]\s+/u, (marker, next) =>
      Number(next) === step ? ' ' : marker,
    )
  }
  return body
}

function validateSequence(raw: Record<string, unknown>): SceneSpecValidation {
  const title = nonEmpty(raw.title, '/title', '标题', 80)
  if (isIssue(title)) return { ok: false, issue: title }
  const fail = (path: string, message: string) => ({ ok: false as const, issue: { path, message } })
  if (
    !Array.isArray(raw.participants) ||
    raw.participants.length < 2 ||
    raw.participants.length > 8
  )
    return fail('/participants', '时序图需要 2 到 8 名参与者')
  const participants: string[] = []
  for (const [i, name] of raw.participants.entries()) {
    const path = '/participants/' + i
    const role = nonEmpty(name, path, '参与者名称', 32)
    if (isIssue(role)) return { ok: false, issue: role }
    if (participants.includes(role)) return fail(path, '参与者名称不能重复：' + role)
    participants.push(role)
  }
  if (!Array.isArray(raw.messages) || !raw.messages.length || raw.messages.length > 40)
    return fail('/messages', '时序图需要 1 到 40 条消息')
  const messages: SequenceMessage[] = []
  for (const [i, message] of raw.messages.entries()) {
    const path = '/messages/' + i
    if (!message || typeof message !== 'object' || Array.isArray(message))
      return fail(path, '时序消息必须包含 from、to 和 text')
    const { from, to, reply } = message
    if (!participants.includes(from) || !participants.includes(to))
      return fail(path, 'from 和 to 须使用参与者原名：' + participants.join('、'))
    if (from === to)
      return fail(
        path,
        '第 ' +
          (i + 1) +
          ' 步出现自调用，请把内部操作并入相邻消息，from 和 to 使用不同的参与者原名，并保留用户指定的步骤总数',
      )
    if (reply !== undefined && typeof reply !== 'boolean')
      return fail(path + '/reply', 'reply 必须是布尔值')
    const text = nonEmpty(sequenceText(message.text, i + 1), path + '/text', '消息文字', 48)
    if (isIssue(text)) return { ok: false, issue: text }
    messages.push({ from, to, text, ...(reply === undefined ? {} : { reply }) })
  }
  return { ok: true, spec: { template: 'sequence', title, participants, messages } }
}

/** 只接受当前支持的模板;未知模板明确拒绝,不做静默降级。 */
export function validateSceneSpec(input: unknown): SceneSpecValidation {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return { ok: false, issue: { path: '/', message: 'scene 必须是对象' } }
  }
  const raw = input as Record<string, unknown>
  if (raw.template === 'gantt') return validateGantt(raw)
  if (raw.template === 'sequence') return validateSequence(raw)
  if (
    raw.template !== 'mindmap' &&
    raw.template !== 'product-mindmap' &&
    raw.template !== 'product-poster' &&
    raw.template !== 'comparison-table' &&
    raw.template !== 'timeline' &&
    raw.template !== 'editorial-poster'
  ) {
    return {
      ok: false,
      issue: {
        path: '/template',
        message:
          "template 只支持 'mindmap' / 'product-mindmap' / 'product-poster' / 'comparison-table' / 'timeline' / 'gantt' / 'sequence' / 'editorial-poster'",
      },
    }
  }
  const template = raw.template
  if (template === 'mindmap') {
    const budget: MindmapBudget = { count: 0 }
    const result = validateMindmap(raw, budget)
    // 总量是树级约束。仅在整棵树通过结构校验后，才把错误定位到第一个超限节点。
    if (!result.ok && result.issue.path === '/branches' && budget.overflow) {
      return { ok: false, issue: { ...result.issue, path: budget.overflow } }
    }
    return result
  }
  if (template === 'comparison-table') {
    return validateComparisonTable(raw)
  }
  if (template === 'timeline') {
    return validateTimeline(raw)
  }
  if (template === 'editorial-poster') {
    return validateEditorialPoster(raw)
  }
  const title = nonEmpty(raw.title, '/title', '标题', 80)
  if (isIssue(title)) return { ok: false, issue: title }
  const root = nonEmpty(raw.root, '/root', '根节点', 40)
  if (isIssue(root)) return { ok: false, issue: root }
  const subtitle =
    raw.subtitle === undefined || raw.subtitle === ''
      ? undefined
      : nonEmpty(raw.subtitle, '/subtitle', '副标题', 100)
  if (isIssue(subtitle)) return { ok: false, issue: subtitle }
  const timelineLabel =
    raw.timelineLabel === undefined || raw.timelineLabel === ''
      ? undefined
      : nonEmpty(raw.timelineLabel, '/timelineLabel', '时间轴标题', 30)
  if (isIssue(timelineLabel)) return { ok: false, issue: timelineLabel }
  const intro =
    raw.intro === undefined || raw.intro === ''
      ? undefined
      : nonEmpty(raw.intro, '/intro', '简介', 240)
  if (isIssue(intro)) return { ok: false, issue: intro }
  const suitableFor =
    raw.suitableFor === undefined || raw.suitableFor === ''
      ? undefined
      : nonEmpty(raw.suitableFor, '/suitableFor', '适合人群', 100)
  if (isIssue(suitableFor)) return { ok: false, issue: suitableFor }
  const conclusion =
    raw.conclusion === undefined || raw.conclusion === ''
      ? undefined
      : nonEmpty(raw.conclusion, '/conclusion', '结论', 100)
  if (isIssue(conclusion)) return { ok: false, issue: conclusion }

  const branches = raw.branches
  const maxBranches = template === 'product-poster' ? 4 : MAX_PRODUCT_BRANCHES
  if (!Array.isArray(branches) || branches.length < 2 || branches.length > maxBranches) {
    return {
      ok: false,
      issue: { path: '/branches', message: `branches 必须是 2 到 ${maxBranches} 项数组` },
    }
  }
  const parsedBranches: ProductMindmapSpec['branches'][number][] = []
  const labels = new Set<string>()
  for (let index = 0; index < branches.length; index += 1) {
    const item = branches[index]
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      return { ok: false, issue: { path: `/branches/${index}`, message: '分支必须是对象' } }
    }
    const branch = item as Record<string, unknown>
    const label = nonEmpty(branch.label, `/branches/${index}/label`, '分支名称', 40)
    if (isIssue(label)) return { ok: false, issue: label }
    if (labels.has(label)) {
      return {
        ok: false,
        issue: { path: `/branches/${index}/label`, message: `分支名称 '${label}' 重复` },
      }
    }
    labels.add(label)
    let detail: string | undefined
    if (branch.detail !== undefined && branch.detail !== '') {
      const parsed = nonEmpty(branch.detail, `/branches/${index}/detail`, '分支说明', 120)
      if (isIssue(parsed)) return { ok: false, issue: parsed }
      detail = parsed
    }
    parsedBranches.push({ label, ...(detail === undefined ? {} : { detail }) })
  }

  const specs = raw.specs
  const maxSpecs = template === 'product-poster' ? 4 : 8
  if (!Array.isArray(specs) || specs.length < 1 || specs.length > maxSpecs) {
    return {
      ok: false,
      issue: { path: '/specs', message: `specs 必须是 1 到 ${maxSpecs} 项数组` },
    }
  }

  let price: string | undefined
  if (template === 'product-poster' && raw.price !== undefined && raw.price !== '') {
    const parsed = nonEmpty(raw.price, '/price', '价格', 40)
    if (isIssue(parsed)) return { ok: false, issue: parsed }
    price = parsed
  }
  let image: { url: string; alt?: string } | undefined
  if (template === 'product-poster' && raw.image !== undefined) {
    if (typeof raw.image !== 'object' || raw.image === null || Array.isArray(raw.image)) {
      return { ok: false, issue: { path: '/image', message: 'image 必须是对象' } }
    }
    const rawImage = raw.image as Record<string, unknown>
    if (
      typeof rawImage.url !== 'string' ||
      !/^(https?:\/\/|data:image\/|\/api\/generated\/)/.test(rawImage.url)
    ) {
      return {
        ok: false,
        issue: {
          path: '/image/url',
          message: 'image.url 必须是 http(s)、data:image 或 /api/generated/ URL',
        },
      }
    }
    const alt =
      rawImage.alt === undefined ? undefined : nonEmpty(rawImage.alt, '/image/alt', '图片说明', 120)
    if (isIssue(alt)) return { ok: false, issue: alt }
    image = { url: rawImage.url, ...(alt === undefined ? {} : { alt }) }
  }
  const parsedSpecs: ProductMindmapSpec['specs'][number][] = []
  for (let index = 0; index < specs.length; index += 1) {
    const item = specs[index]
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      return { ok: false, issue: { path: `/specs/${index}`, message: '参数项必须是对象' } }
    }
    const spec = item as Record<string, unknown>
    const label = nonEmpty(spec.label, `/specs/${index}/label`, '参数名', 30)
    if (isIssue(label)) return { ok: false, issue: label }
    const value = nonEmpty(spec.value, `/specs/${index}/value`, '参数值', 60)
    if (isIssue(value)) return { ok: false, issue: value }
    // 不能把整张参数卡写成“待确认”:没有可靠来源时应该先要资料/联网,而不是生成占位图
    if (/^(待确认|待核实|待补充|未知|暂无|需确认|n\/a|—|-)$/i.test(value.trim())) {
      return {
        ok: false,
        issue: {
          path: `/specs/${index}/value`,
          message:
            '参数值不能是“待确认/未知”等占位符:请先获取产品资料(链接/搜索)或只保留已确认的参数,不要生成整屏待确认',
        },
      }
    }
    parsedSpecs.push({ label, value })
  }

  const common = {
    title,
    root,
    ...(subtitle === undefined ? {} : { subtitle }),
    ...(intro === undefined ? {} : { intro }),
    ...(suitableFor === undefined ? {} : { suitableFor }),
    ...(conclusion === undefined ? {} : { conclusion }),
    branches: parsedBranches,
    specs: parsedSpecs,
  }
  if (template === 'product-poster') {
    return {
      ok: true,
      spec: {
        template: 'product-poster',
        ...common,
        ...(price === undefined ? {} : { price }),
        ...(image === undefined ? {} : { image }),
      },
    }
  }
  return { ok: true, spec: { template: 'product-mindmap', ...common } }
}

function shapesOverlap(a: CanvasElement, b: CanvasElement): boolean {
  const boxA = computeBoundingBox(a.position, a.size)
  const boxB = computeBoundingBox(b.position, b.size)
  return (
    boxA.x < boxB.x + boxB.width - 0.01 &&
    boxA.x + boxA.width > boxB.x + 0.01 &&
    boxA.y < boxB.y + boxB.height - 0.01 &&
    boxA.y + boxA.height > boxB.y + 0.01
  )
}

/** 数据安全网:边界、ID 唯一、连线引用、实体节点不重叠。 */
export function validateSceneLayout(layout: SceneLayout): SceneLayoutValidation {
  const ids = new Set<string>()
  const byId = new Map<string, CanvasElement>()
  for (const element of layout.elements) {
    if (ids.has(element.id)) {
      return { ok: false, issue: { path: '/elements', message: `元素 ID '${element.id}' 重复` } }
    }
    ids.add(element.id)
    byId.set(element.id, element)
    const { x, y } = element.position
    const { width, height } = element.size
    if (
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      !Number.isFinite(width) ||
      !Number.isFinite(height) ||
      width < 0 ||
      height < 0
    ) {
      return {
        ok: false,
        issue: { path: `/elements/${element.id}`, message: '元素几何必须是有限非负数' },
      }
    }
    if (x < 24 || y < 24 || x + width > layout.width - 24 || y + height > layout.height - 24) {
      return {
        ok: false,
        issue: {
          path: `/elements/${element.id}`,
          message: `元素 '${element.id}' 超出画布安全边距`,
        },
      }
    }
  }

  for (const element of layout.elements) {
    if (element.type !== 'connector') continue
    if (!byId.has(element.fromId) || !byId.has(element.toId)) {
      return {
        ok: false,
        issue: { path: `/elements/${element.id}`, message: 'connector 引用的端点不存在' },
      }
    }
    if (element.fromId === element.toId) {
      return {
        ok: false,
        issue: { path: `/elements/${element.id}`, message: 'connector 不允许自连' },
      }
    }
  }

  const shapes = layout.elements.filter((element) => element.type === 'shape')
  for (let index = 0; index < shapes.length; index += 1) {
    for (let other = index + 1; other < shapes.length; other += 1) {
      const a = shapes[index]!
      const b = shapes[other]!
      // 允许完全包含的装饰性面板(例如参数卡内部的结论胶囊),仍拒绝部分重叠
      const boxA = computeBoundingBox(a.position, a.size)
      const boxB = computeBoundingBox(b.position, b.size)
      const aContainsB =
        boxA.x <= boxB.x &&
        boxA.y <= boxB.y &&
        boxA.x + boxA.width >= boxB.x + boxB.width &&
        boxA.y + boxA.height >= boxB.y + boxB.height
      const bContainsA =
        boxB.x <= boxA.x &&
        boxB.y <= boxA.y &&
        boxB.x + boxB.width >= boxA.x + boxA.width &&
        boxB.y + boxB.height >= boxA.y + boxA.height
      if (!aContainsB && !bContainsA && shapesOverlap(a, b)) {
        return {
          ok: false,
          issue: {
            path: `/elements/${shapes[index]!.id}`,
            message: `图形 '${shapes[index]!.id}' 与 '${shapes[other]!.id}' 重叠`,
          },
        }
      }
    }
  }

  const texts = layout.elements.filter((element) => element.type === 'text')
  for (let index = 0; index < texts.length; index += 1) {
    for (let other = index + 1; other < texts.length; other += 1) {
      if (shapesOverlap(texts[index]!, texts[other]!)) {
        return {
          ok: false,
          issue: {
            path: `/elements/${texts[index]!.id}`,
            message: `文本 '${texts[index]!.id}' 与 '${texts[other]!.id}' 的排版框重叠`,
          },
        }
      }
    }
  }
  return { ok: true }
}
