const UNIT_RE = /\p{Script=Han}|(?:(?!\p{Script=Han})[\p{L}\p{N}])+(?:['’-](?:(?!\p{Script=Han})[\p{L}\p{N}])+)*/gu;

export function countTextUnits(text: string): number {
  let count = 0;
  UNIT_RE.lastIndex = 0;
  while (UNIT_RE.exec(text) !== null) count++;
  return count;
}

export function markdownTextForCount(markdown: string): string {
  return markdown
    .replace(/!\[([^\]]*)\]\([^\n)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^\n)]*\)/g, '$1')
    .replace(/<https?:\/\/[^>]+>/gi, ' ')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/^\s{0,3}(?:```|~~~).*$/gm, ' ')
    .replace(/<[^>]+>/g, ' ');
}

export function countMarkdownUnits(markdown: string): number {
  return countTextUnits(markdownTextForCount(markdown));
}
