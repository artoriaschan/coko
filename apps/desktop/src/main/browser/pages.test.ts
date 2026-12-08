// 内置浏览器的网页列表（main/browser/pages.ts）：按 Session 区分的权威数据与 COKO_HOME/data/browser/pages.json 的持久化、读回校验。
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'
import { createBrowserPages } from './pages.ts'

async function dir() {
  const root = await mkdtemp(join(tmpdir(), 'coko-browser-pages-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  return { root, file: join(root, 'browser', 'pages.json') }
}

const open = (file: string) => {
  const pages = createBrowserPages({ file, debounceMs: 0 })
  pages.load()
  return pages
}

describe('网页列表', () => {
  it('按 Session 分配递增的网页 id，各 Session 互不可见；记录网址与标题', async () => {
    const { file } = await dir()
    const pages = open(file)
    expect(pages.create('s-a').id).toBe('1')
    expect(pages.create('s-a', 'http://127.0.0.1/x').id).toBe('2')
    expect(pages.create('s-b').id).toBe('1')
    pages.update('s-a', '1', { url: 'http://127.0.0.1/a', title: 'A' })
    expect(pages.list('s-a')).toEqual([
      { id: '1', url: 'http://127.0.0.1/a', title: 'A', loaded: true },
      { id: '2', url: 'http://127.0.0.1/x', title: '', loaded: true },
    ])
    expect(pages.list('s-b').map((page) => page.id)).toEqual(['1'])
    expect(pages.list('s-none')).toEqual([])
    expect(pages.get('s-b', '2')).toBeUndefined()
    await pages.flush()
  })

  it('重启后恢复每个 Session 的网页（未加载）；关闭的网页 id 不复用；文件权限 0600', async () => {
    const { file } = await dir()
    const first = open(file)
    first.create('s-a', 'http://127.0.0.1/a')
    first.create('s-a', 'http://127.0.0.1/b')
    first.create('s-b', 'http://127.0.0.1/c')
    first.close('s-a', '2')
    await first.flush()
    expect((await stat(file)).mode & 0o777).toBe(0o600)

    const second = open(file)
    expect(second.list('s-a')).toEqual([{ id: '1', url: 'http://127.0.0.1/a', title: '', loaded: false }])
    expect(second.list('s-b')).toEqual([{ id: '1', url: 'http://127.0.0.1/c', title: '', loaded: false }])
    expect(second.create('s-a').id).toBe('3')
    // 选中或 Agent 访问时才加载。
    expect(second.activate('s-a', '1')).toBe(true)
    expect(second.get('s-a', '1')?.loaded).toBe(true)
    expect(second.activate('s-a', '2')).toBe(false)
    await second.flush()
  })

  it('Agent 首次使用浏览器只记一次并跨重启保留；关闭全部网页不清除，永久删除时清除（BR-14）', async () => {
    const { file } = await dir()
    const first = open(file)
    first.create('s-a', 'http://127.0.0.1/a')
    expect(first.markAgentUsed('s-a')).toBe(true)
    expect(first.markAgentUsed('s-a')).toBe(false)
    first.close('s-a', '1')
    expect(first.markAgentUsed('s-a')).toBe(false)
    first.create('s-b')
    await first.flush()

    const second = open(file)
    expect(second.markAgentUsed('s-a')).toBe(false)
    expect(second.markAgentUsed('s-b')).toBe(true)
    second.forget(['s-b'])
    second.create('s-b')
    expect(second.markAgentUsed('s-b')).toBe(true)
    await second.flush()
  })

  it('永久删除的 Session 的网页与编号一并移除并落盘；其他 Session 不受影响', async () => {
    const { file } = await dir()
    const pages = open(file)
    pages.create('s-a')
    pages.create('s-child')
    pages.create('s-b')
    expect(pages.forget(['s-a', 's-child', 's-unknown'])).toEqual(['s-a', 's-child'])
    expect(pages.sessionIds()).toEqual(['s-b'])
    await pages.flush()
    expect(Object.keys(JSON.parse(await readFile(file, 'utf8')).sessions)).toEqual(['s-b'])
    const reopened = open(file)
    expect(reopened.create('s-a').id).toBe('1')
    await reopened.flush()
  })

  it('变化通知带 Session id', async () => {
    const { file } = await dir()
    const pages = open(file)
    const changed: string[] = []
    pages.onChange((sessionId) => changed.push(sessionId))
    pages.create('s-a')
    pages.update('s-a', '1', { title: 'T' })
    pages.update('s-a', '1', { title: 'T' })
    pages.activate('s-a', '1')
    pages.close('s-a', '1')
    pages.forget(['s-a'])
    expect(changed).toEqual(['s-a', 's-a', 's-a', 's-a'])
    await pages.flush()
  })

  it('文件损坏或版本未知：改名保留，从空列表开始', async () => {
    const { root, file } = await dir()
    await mkdir(join(root, 'browser'))
    for (const content of ['{not json', JSON.stringify({ version: 2, sessions: {} }), JSON.stringify({ version: 1, sessions: { s: { nextId: 'x' } } })]) {
      await writeFile(file, content)
      const pages = open(file)
      expect(pages.sessionIds()).toEqual([])
      const names = await readdir(join(root, 'browser'))
      expect(names.some((name) => name.startsWith('pages.json.corrupt-'))).toBe(true)
      expect(names).not.toContain('pages.json')
      for (const name of names) await rm(join(root, 'browser', name))
    }
  })

  it('写入失败时保留内存状态，下一次变化重试', async () => {
    const { root, file } = await dir()
    const pages = open(file)
    await mkdir(join(root, 'browser'))
    await chmod(join(root, 'browser'), 0o500)
    pages.create('s-a', 'http://127.0.0.1/a')
    await pages.flush()
    expect(pages.list('s-a')).toHaveLength(1)
    await expect(stat(file)).rejects.toThrow('ENOENT')
    await chmod(join(root, 'browser'), 0o700)
    pages.create('s-a', 'http://127.0.0.1/b')
    await pages.flush()
    expect(JSON.parse(await readFile(file, 'utf8')).sessions['s-a'].pages.map((page: { url: string }) => page.url)).toEqual([
      'http://127.0.0.1/a',
      'http://127.0.0.1/b',
    ])
  })
})
