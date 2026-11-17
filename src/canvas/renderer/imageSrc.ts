/** 远程图片统一走同源代理,避免新闻站防盗链/CORS 导致画布空白。 */
export function displayImageSrc(src: string): string {
  if (/^https?:\/\//i.test(src)) return `/api/image?url=${encodeURIComponent(src)}`
  return src
}
