/** Кусок текста сообщения: обычный текст или ссылка (url — куда она ведёт) */
export interface TextPart {
  text: string
  url?: string
}

/** http(s)://… или www.… до пробела; кавычки и угловые скобки ссылку заканчивают */
const LINK = /(?:https?:\/\/|www\.)[^\s<>"«»]+/gi

/** Знаки в конце, которые обычно относятся к предложению, а не к ссылке */
const TRAILING = ".,!?;:'’)]}"

/**
 * Делит текст на обычные куски и ссылки, чтобы ссылки можно было нажать.
 * Только http и https: другие схемы (javascript:, file:) ссылками не считаем.
 */
export function splitLinks(text: string): TextPart[] {
  const parts: TextPart[] = []
  let last = 0
  for (const match of text.matchAll(LINK)) {
    const start = match.index
    // Ссылка — с начала слова: в «abcwww.x» это не ссылка
    if (start > 0 && /[\p{L}\p{N}_]/u.test(text[start - 1] ?? '')) {
      continue
    }
    const link = trimTrailing(match[0])
    if (
      /^(?:https?:\/\/|www\.)$/i.test(link) ||
      !/[\p{L}\p{N}]/u.test(link.replace(/^(?:https?:\/\/|www\.)/i, ''))
    ) {
      continue
    }
    if (start > last) {
      parts.push({ text: text.slice(last, start) })
    }
    parts.push({ text: link, url: /^www\./i.test(link) ? `https://${link}` : link })
    last = start + link.length
  }
  if (last < text.length) {
    parts.push({ text: text.slice(last) })
  }
  return parts
}

/** «https://a.ru/x).» → «https://a.ru/x»; скобка, открытая внутри ссылки (…_(значение)), остаётся */
function trimTrailing(link: string): string {
  let end = link.length
  while (end > 0 && TRAILING.includes(link[end - 1] ?? '')) {
    const head = link.slice(0, end)
    if (link[end - 1] === ')' && count(head, '(') >= count(head, ')')) {
      break
    }
    end -= 1
  }
  return link.slice(0, end)
}

function count(text: string, char: string): number {
  return text.split(char).length - 1
}
