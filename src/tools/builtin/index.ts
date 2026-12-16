/**
 * 内置工具接入(M1 任务 2.x)。
 *
 * 只暴露注册入口(createBuiltinToolRegistry / registerBuiltinTools),
 * 不导出具体 handler——registry 是唯一执行入口(spec「幂等校验路径:不存在绕过校验的入口」),
 * 调用方(组装层/Runtime)只能经 registry.execute / registry.dryRun 触达工具。
 */

import { createToolRegistry, type BuiltinToolRegistry } from '../registry'
import type { MentionScope } from '../mention-scope'
import type { CanvasStoreSnapshot } from '../../shared/store'
import type { CanvasElementSearcher, SearchMode } from '../../agent/search'
import { createElementsHandler, createElementsTool } from './create-elements'
import { createSceneHandler, createSceneTool } from './create-scene'
import { deleteElementsHandler, deleteElementsTool } from './delete-elements'
import { updateElementsHandler, updateElementsTool } from './update-elements'
import { webSearchHandler, webSearchTool } from './web-search'
import { reflowSceneHandler, reflowSceneTool } from './reflow-scene'
import { createSearchElementsHandler, searchElementsTool } from './search-elements'
import { arrangeElementsHandler, arrangeElementsTool } from './arrange-elements'
import { researchBriefHandler, researchBriefTool } from './research-brief'
import { researchWebHandler, researchWebTool } from './research-web'
import { analyzeReferenceHandler, analyzeReferenceTool } from './analyze-reference'
import { generateImageHandler, generateImageTool } from './generate-image'
import { environmentImageHandler, environmentImageTool } from './environment-image'
import { connectElementsHandler, connectElementsTool } from './connect-elements'
import { inspectCanvasHandler, inspectCanvasTool } from './inspect-canvas'
import {
  createSummarizeCanvasHistoryHandler,
  summarizeCanvasHistoryTool,
} from './summarize-history'

export interface BuiltinToolRegistryOptions {
  readonly getMentionScope?: (episode: string) => MentionScope | undefined
  readonly searcher?: CanvasElementSearcher
  readonly defaultSearchMode?: SearchMode
  readonly getStoreSnapshot?: () => CanvasStoreSnapshot
  readonly getLocalActorIds?: () => string | ReadonlySet<string> | undefined
  readonly getPeerNames?: () => Readonly<Record<string, string>> | undefined
}

/** 向已有注册表注册全部内置工具。 */
export function registerBuiltinTools(
  registry: BuiltinToolRegistry,
  options: BuiltinToolRegistryOptions = {},
): void {
  registry.register(createElementsTool, createElementsHandler)
  registry.register(createSceneTool, createSceneHandler)
  registry.register(updateElementsTool, updateElementsHandler)
  registry.register(connectElementsTool, connectElementsHandler)
  registry.register(webSearchTool, webSearchHandler)
  registry.register(reflowSceneTool, reflowSceneHandler)
  registry.register(
    searchElementsTool,
    createSearchElementsHandler({
      searcher: options.searcher,
      defaultMode: options.defaultSearchMode,
    }),
  )
  registry.register(
    summarizeCanvasHistoryTool,
    createSummarizeCanvasHistoryHandler({
      getStoreSnapshot: options.getStoreSnapshot,
      getLocalActorIds: options.getLocalActorIds,
      getPeerNames: options.getPeerNames,
    }),
  )
  registry.register(arrangeElementsTool, arrangeElementsHandler)
  registry.register(inspectCanvasTool, inspectCanvasHandler)
  registry.register(researchBriefTool, researchBriefHandler)
  registry.register(researchWebTool, researchWebHandler)
  registry.register(analyzeReferenceTool, analyzeReferenceHandler)
  registry.register(generateImageTool, generateImageHandler)
  registry.register(environmentImageTool, environmentImageHandler)
  registry.register(deleteElementsTool, deleteElementsHandler)
}

/** 创建已注册全部内置工具的注册表(组装层默认装配入口)。 */
export function createBuiltinToolRegistry(
  options: BuiltinToolRegistryOptions = {},
): BuiltinToolRegistry {
  const registry = createToolRegistry(options.getMentionScope)
  registerBuiltinTools(registry, options)
  return registry
}
