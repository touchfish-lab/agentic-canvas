import { expect, test, type Locator, type Page } from '@playwright/test'
import { THEME_PRESETS, type ThemePresetId } from '../../../src/app/themePresets'
import {
  expectTextContrastAtLeast,
  measureTextContrast,
  switchThemePreset,
  type ContrastSample,
} from '../../helpers/a11y'
import { openBlankCanvasWorkspace, sendPromptInRightAgent } from '../../helpers/workbench'

const PRESET_IDS = THEME_PRESETS.map((preset) => preset.id) as readonly ThemePresetId[]
const APPLY_MODES = ['auto', 'preview'] as const
const AUTO_APPLY_TEST_ID = 'auto-apply-mode-toggle'
const PREVIEW_TEST_ID = 'preview-mode-toggle'

const AUTO_APPLY_LABEL = '自动应用'
const PREVIEW_LABEL = '改动前先预览'
const AUTO_APPLY_DESC = 'Agent 的改动直接写入画布'
const PREVIEW_DESC = 'Agent 修改画布前会先展示半透明预览并等待确认'

type ApplyMode = (typeof APPLY_MODES)[number]

interface SwitchOptionState {
  readonly text: string
  readonly pressed: string | null
  readonly active: boolean
  readonly title: string | null
}

function switchIn(root: Locator) {
  return {
    group: root.getByTestId('apply-mode-switch'),
    autoApply: root.getByTestId(AUTO_APPLY_TEST_ID),
    preview: root.getByTestId(PREVIEW_TEST_ID),
  }
}

function optionLabels(mode: ApplyMode) {
  return mode === 'auto'
    ? { active: [AUTO_APPLY_LABEL, AUTO_APPLY_DESC], inactive: [PREVIEW_LABEL, PREVIEW_DESC] }
    : { active: [PREVIEW_LABEL, PREVIEW_DESC], inactive: [AUTO_APPLY_LABEL, AUTO_APPLY_DESC] }
}

/** 断言开关处于指定模式：文案、激活样式类、aria-pressed 与悬停提示四者一致，且只有一项激活 */
async function expectApplyMode(root: Locator, mode: ApplyMode): Promise<void> {
  const { group, autoApply, preview } = switchIn(root)
  await expect(group).toHaveAttribute('role', 'group')
  await expect(group).toHaveAttribute('aria-label', 'Agent 改动画布的应用方式')
  await expect(autoApply).toHaveText(AUTO_APPLY_LABEL)
  await expect(preview).toHaveText(PREVIEW_LABEL)
  await expect(group.getByRole('button')).toHaveCount(2)

  const active = mode === 'auto' ? autoApply : preview
  const inactive = mode === 'auto' ? preview : autoApply
  await expect(active).toHaveClass(/\bactive\b/)
  await expect(active).toHaveAttribute('aria-pressed', 'true')
  await expect(inactive).not.toHaveClass(/\bactive\b/)
  await expect(inactive).toHaveAttribute('aria-pressed', 'false')
  await expect(group.locator('.composer-mode-option.active')).toHaveCount(1)

  const { active: activeText, inactive: inactiveText } = optionLabels(mode)
  await expect(active).toHaveAttribute('title', `当前为「${activeText[0]}」：${activeText[1]}`)
  await expect(inactive).toHaveAttribute(
    'title',
    `点击后切换为「${inactiveText[0]}」：${inactiveText[1]}`,
  )
}

/** 读取开关内各选项的文案、aria-pressed、激活类与悬停提示，用于两处入口的一致性比对 */
function readSwitchState(group: Locator): Promise<SwitchOptionState[]> {
  return group.evaluate((el) =>
    Array.from(el.querySelectorAll('button')).map((button) => ({
      text: button.textContent ?? '',
      pressed: button.getAttribute('aria-pressed'),
      active: button.classList.contains('active'),
      title: button.getAttribute('title'),
    })),
  )
}

/** 读取元素的文字色、底色与描边色，用于确认其它输入框控件外观未被波及 */
function readControlColors(locator: Locator): Promise<string> {
  return locator.evaluate((el) => {
    const style = getComputedStyle(el)
    return `${style.color}|${style.backgroundColor}|${style.borderColor}`
  })
}

/** 读取某个主题 token 在当前页面解析出的颜色 */
function readThemeToken(page: Page, token: string): Promise<string> {
  return page.evaluate((name) => {
    const probe = document.createElement('span')
    probe.style.color = `var(${name})`
    document.body.append(probe)
    const color = getComputedStyle(probe).color
    probe.remove()
    return color
  }, token)
}

/** 等待主题切换引发的过渡动画结束，保证随后读取的是稳定的计算样式 */
async function settleStyles(group: Locator): Promise<void> {
  await group.evaluate(
    (el) =>
      new Promise<void>((resolve) => {
        // 先过两帧让过渡真正启动，再等开关子树内的全部动画收尾
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            void Promise.all(
              el.getAnimations({ subtree: true }).map((animation) => animation.finished),
            ).then(() => resolve())
          }),
        )
      }),
  )
}

/** 解析度量工具返回的 rgb()/rgba() 颜色，按 WCAG 相对亮度公式计算两种颜色的对比度 */
function contrastBetween(left: string, right: string): number {
  const parse = (color: string): [number, number, number] => {
    const parts =
      /rgba?\(([^)]+)\)/
        .exec(color)?.[1]!
        .split(/[,\s/]+/)
        .map(Number) ?? []
    return [parts[0]!, parts[1]!, parts[2]!]
  }
  const luminance = ([r, g, b]: [number, number, number]): number => {
    const channel = (value: number) => {
      const s = value / 255
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
    }
    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
  }
  const a = luminance(parse(left))
  const b = luminance(parse(right))
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

/** 元素自身 background-color 是否不透明（即文字实际落在元素自己的底色上） */
function hasOpaqueBackground(locator: Locator): Promise<boolean> {
  return locator.evaluate((el) => {
    const channels = /rgba?\(([^)]+)\)/.exec(getComputedStyle(el).backgroundColor)?.[1]
    return channels !== undefined && channels.split(/[,\s/]+/).length < 4
  })
}

/**
 * 断言开关选项文字对比度不低于 3:1，返回实测样本。
 * 深色预设下输入区是渐变底，公共度量工具会因祖先链存在背景图而拒绝断言；开关的激活项与轨道
 * 自身都是不透明底色，文字不受渐变影响，因此先确认承载文字的表面不透明，再放行该标记。
 */
async function expectSwitchTextContrast(
  option: Locator,
  ownSurface: Locator,
  label: string,
): Promise<ContrastSample> {
  // 点击切换或切主题后选项有 140ms 颜色过渡：先等动画收尾，否则高负载下会读到半透明的中间值
  await settleStyles(option)
  const sample = await measureTextContrast(option)
  if (sample.hasBackgroundImage) {
    expect(
      await hasOpaqueBackground(ownSurface),
      `${label}：祖先链存在背景图，且承载文字的表面不是不透明底色，测量结果不可信`,
    ).toBe(true)
  }
  return expectTextContrastAtLeast(option, 3, { label, allowBackgroundImage: true })
}

test.describe('F9 体验巡查修复回归 · issue #158 应用方式开关', () => {
  test('@F9.16 默认高亮「自动应用」，切到「改动前先预览」后改动前出现预览确认，切回后直接写入', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)
    const commandBar = page.locator('.canvas-command-bar')
    const elements = page.locator('.canvas-frame svg g[data-element-id]')
    const approvalCard = commandBar.getByTestId('dryrun-approval-card')
    const sendButton = commandBar.getByRole('button', { name: '发送' })

    // 1. 清空本地数据后的默认状态：自动应用生效，开关高亮「自动应用」，另一项未激活
    await expectApplyMode(commandBar, 'auto')
    // 两个选项都可见，开关完整落在统一画布指令栏内而不被裁切
    const { group, autoApply, preview } = switchIn(commandBar)
    await expect(autoApply).toBeVisible()
    await expect(preview).toBeVisible()
    const [switchBox, commandBarBox] = await Promise.all([
      group.boundingBox(),
      commandBar.boundingBox(),
    ])
    expect(switchBox).not.toBeNull()
    expect(commandBarBox).not.toBeNull()
    expect(switchBox!.x).toBeGreaterThanOrEqual(commandBarBox!.x)
    expect(switchBox!.x + switchBox!.width).toBeLessThanOrEqual(
      commandBarBox!.x + commandBarBox!.width,
    )

    // 2. 自动应用：指令直接落库为 6 个元素，全程不出现预览确认卡
    await sendPromptInRightAgent(page, '生成示例流程图')
    await expect(elements).toHaveCount(6)
    await expect(sendButton).toBeVisible()
    await expect(approvalCard).toHaveCount(0)

    // 3. 点一下「改动前先预览」：高亮项与 aria-pressed 翻转，悬停提示随之互换
    await commandBar.getByTestId(PREVIEW_TEST_ID).click()
    await expectApplyMode(commandBar, 'preview')

    // 4. 预览：改动前出现确认卡与半透明预览层，拒绝后画布元素数量不变
    await sendPromptInRightAgent(page, '生成示例流程图')
    await expect(approvalCard).toBeVisible()
    await expect(approvalCard).toHaveAttribute('data-approval-reason', 'preview')
    await expect(page.locator('g[data-layer="dry-run-preview"]')).toBeVisible()
    await expect(elements).toHaveCount(6)
    await commandBar.getByTestId('dryrun-reject-btn').click()
    await expect(approvalCard).toHaveCount(0)
    await expect(elements).toHaveCount(6)
    await expect(sendButton).toBeVisible()

    // 5. 切回「自动应用」：同一条指令不再弹确认卡，6 个新元素直接追加写入画布（6 → 12）
    await commandBar.getByTestId(AUTO_APPLY_TEST_ID).click()
    await expectApplyMode(commandBar, 'auto')
    await sendPromptInRightAgent(page, '生成示例流程图')
    await expect(elements).toHaveCount(12)
    await expect(sendButton).toBeVisible()
    await expect(approvalCard).toHaveCount(0)

    // 6. 开关反映的是持久化后的实际模式：切到预览再刷新页面，仍高亮「改动前先预览」
    await commandBar.getByTestId(PREVIEW_TEST_ID).click()
    await expectApplyMode(commandBar, 'preview')
    await page.reload()
    await expect(page.locator('.canvas-command-bar')).toBeVisible()
    await expectApplyMode(page.locator('.canvas-command-bar'), 'preview')
  })

  test('@F9.16 8 套主题预设下两种生效模式的激活项与未激活项均可区分且文字对比度不低于 3:1', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)
    const commandBar = page.locator('.canvas-command-bar')
    const { group, autoApply, preview } = switchIn(commandBar)
    const modelPill = commandBar.getByTestId('model-config-trigger')
    const thinkingActive = commandBar.getByTestId('thinking-effort-off')
    const neighborStyles = new Map<string, string>()

    for (const mode of APPLY_MODES) {
      const target = mode === 'auto' ? autoApply : preview
      if ((await target.getAttribute('aria-pressed')) !== 'true') {
        await target.click()
      }
      await expectApplyMode(commandBar, mode)

      for (const presetId of PRESET_IDS) {
        await switchThemePreset(page, presetId)
        await settleStyles(group)

        // 主题只改变配色：开关的状态语义不随主题变化
        await expectApplyMode(commandBar, mode)
        const active = mode === 'auto' ? autoApply : preview
        const inactive = mode === 'auto' ? preview : autoApply
        const activeLabel = `${presetId} · 激活项「${optionLabels(mode).active[0]}」`
        const inactiveLabel = `${presetId} · 未激活项「${optionLabels(mode).inactive[0]}」`

        // 激活项文字落在自身实底上，未激活项文字落在轨道上，两者的文字对比度都不低于 3:1
        const activeSample = await expectSwitchTextContrast(active, active, activeLabel)
        const inactiveSample = await expectSwitchTextContrast(inactive, group, inactiveLabel)

        // 激活项底色与未激活项底色可区分（不依赖文字颜色），同样不低于 3:1
        const surface = contrastBetween(activeSample.bg, inactiveSample.bg)
        expect(
          surface,
          `${presetId}：激活项底色 ${activeSample.bg} 与未激活项底色 ${inactiveSample.bg} 的对比度`,
        ).toBeGreaterThanOrEqual(3)
        // 实测值写入用例注释，随 HTML 报告留档备查
        test.info().annotations.push({
          type: 'contrast',
          description: `${presetId} · ${mode === 'auto' ? '自动应用' : '改动前先预览'}生效：激活项文字 ${activeSample.ratio.toFixed(2)}，未激活项文字 ${inactiveSample.ratio.toFixed(2)}，激活项底色对未激活项底色 ${surface.toFixed(2)}`,
        })

        // 激活 / 未激活两态在计算样式上确实不同，且激活项字号不小于 12px
        const [activeColors, inactiveColors, fontSize] = await Promise.all([
          readControlColors(active),
          readControlColors(inactive),
          active.evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize)),
        ])
        expect(activeColors, presetId).not.toBe(inactiveColors)
        expect(fontSize, `${presetId}：激活项字号`).toBeGreaterThanOrEqual(12)

        // 非目标守护：切换应用方式不改变「模型参数」「思考」等其它输入框控件的外观
        const neighbor = `${await readControlColors(modelPill)}|${await readControlColors(thinkingActive)}`
        const recorded = neighborStyles.get(presetId)
        if (recorded === undefined) {
          neighborStyles.set(presetId, neighbor)
        } else {
          expect(neighbor, `${presetId}：切换应用方式不应改变其它输入框控件的外观`).toBe(recorded)
        }
        // 「模型参数」仍沿用主题的弱化文字色（未被模式开关的新样式波及）
        expect(await readControlColors(modelPill)).toContain(
          await readThemeToken(page, '--ac-muted'),
        )
      }
    }
  })

  test('@F9.16 统一画布指令栏与全屏专注对话视图的应用方式开关显示一致并同步切换', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)
    const commandBar = page.locator('.canvas-command-bar')
    const barSwitch = switchIn(commandBar)
    const feedRoot = page.locator('.agent-feed')
    const feed = switchIn(feedRoot)

    // 1. 统一画布指令栏默认自动应用
    await expectApplyMode(commandBar, 'auto')
    const barAuto = await readSwitchState(barSwitch.group)

    // 2. 进入全屏专注对话视图：开关的文案、aria-pressed、激活类与悬停提示逐项相同
    await page.getByTestId('canvas-more-btn').click()
    await page.getByRole('menuitem', { name: /^AI 协作/ }).click()
    await expect(feed.group).toBeVisible()
    await expectApplyMode(feedRoot, 'auto')
    expect(await readSwitchState(feed.group)).toEqual(barAuto)

    // 3. 在全屏对话视图里切到「改动前先预览」；激活项文字对比度同样不低于 3:1
    await feed.preview.click()
    await expectApplyMode(feedRoot, 'preview')
    const feedPreview = await readSwitchState(feed.group)
    await expectSwitchTextContrast(
      feed.preview,
      feed.preview,
      '全屏专注对话视图 · 激活项「改动前先预览」',
    )

    // 两个选项在同一行左右相邻，各自完整落在全屏对话视图的输入区内
    const [autoBox, previewBox, composerBox] = await Promise.all([
      feed.autoApply.boundingBox(),
      feed.preview.boundingBox(),
      feedRoot.locator('.agent-composer').boundingBox(),
    ])
    expect(autoBox).not.toBeNull()
    expect(previewBox).not.toBeNull()
    expect(composerBox).not.toBeNull()
    expect(previewBox!.x).toBeGreaterThanOrEqual(autoBox!.x + autoBox!.width)
    expect(Math.abs(previewBox!.y - autoBox!.y)).toBeLessThan(1)
    expect(previewBox!.x + previewBox!.width).toBeLessThanOrEqual(
      composerBox!.x + composerBox!.width,
    )

    // 4. 回到画布视图：统一画布指令栏反映切换后的模式，与全屏对话视图逐项一致
    await page.locator('.sidebar-nav button[title="画布工作区"]').click()
    await expect(commandBar).toBeVisible()
    await expectApplyMode(commandBar, 'preview')
    expect(await readSwitchState(barSwitch.group)).toEqual(feedPreview)

    // 5. 在统一画布指令栏切回「自动应用」，再次切入全屏对话视图时同步一致
    await barSwitch.autoApply.click()
    await expectApplyMode(commandBar, 'auto')
    const barAutoAgain = await readSwitchState(barSwitch.group)
    expect(barAutoAgain).toEqual(barAuto)
    await page.getByTestId('canvas-more-btn').click()
    await page.getByRole('menuitem', { name: /^AI 协作/ }).click()
    await expect(feed.group).toBeVisible()
    expect(await readSwitchState(feed.group)).toEqual(barAutoAgain)
  })
})
