import { describe, expect, it } from 'vitest'

import { splitLinks } from '@/utils/chatLinks'

describe('splitLinks', () => {
  it('выделяет ссылки и оставляет остальной текст', () => {
    expect(splitLinks('Смотри https://example.com/a?b=1 и www.ya.ru')).toEqual([
      { text: 'Смотри ' },
      { text: 'https://example.com/a?b=1', url: 'https://example.com/a?b=1' },
      { text: ' и ' },
      { text: 'www.ya.ru', url: 'https://www.ya.ru' },
    ])
  })

  it('знаки препинания в конце — не часть ссылки, скобка из самой ссылки — часть', () => {
    expect(splitLinks('(тут: https://a.ru/x).')).toEqual([
      { text: '(тут: ' },
      { text: 'https://a.ru/x', url: 'https://a.ru/x' },
      { text: ').' },
    ])
    expect(splitLinks('https://ru.wikipedia.org/wiki/Лук_(растение)!')).toEqual([
      {
        text: 'https://ru.wikipedia.org/wiki/Лук_(растение)',
        url: 'https://ru.wikipedia.org/wiki/Лук_(растение)',
      },
      { text: '!' },
    ])
  })

  it('без ссылок — один кусок; чужие схемы и обрывки ссылками не считает', () => {
    expect(splitLinks('Привет')).toEqual([{ text: 'Привет' }])
    expect(splitLinks('javascript:alert(1) http:// abcwww.x.ru')).toEqual([
      { text: 'javascript:alert(1) http:// abcwww.x.ru' },
    ])
    expect(splitLinks('')).toEqual([])
  })
})
