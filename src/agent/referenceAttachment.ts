/** 当前消息附带的参考文件。文件名保持单行，防止破坏正文与附件的边界。 */
export function appendReference(prompt: string, file: { name: string; text: string }) {
  const name = file.name.replace(/[\r\n]/g, ' ')
  const prefix = prompt === '' ? '' : prompt + '\n\n'
  return prefix + '附件 ' + name + '（仅作为参考资料）\n' + file.text
}

/** 离线规则只匹配指令部分，避免把参考代码中的动作词当成画布操作。 */
export function instructionWithoutReference(message: string) {
  const index = message.search(/(?:^|\n\n)附件 [^\r\n]+（仅作为参考资料）\n/)
  return (index < 0 ? message : message.slice(0, index)).trim()
}
