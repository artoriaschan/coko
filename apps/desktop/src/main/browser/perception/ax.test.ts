// 页面感知（main/browser/perception/ax.ts）：bu.state 的状态文本、bu.click / bu.type 的可操作性校验与回执、密码框，对假调试会话。
// 模型可见的状态文本与回执对照 tests/fixtures/browser-tool/ 的独立维护快照。
import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import { axNode, axProps, createFakeDebugSession, type FakeAXNode } from '../testing/fake-debug-session.ts'
import { PagePerception, PerceptionError } from './ax.ts'

const snapshot = async (name: string) => (await readFile(new URL(`../../../../../../tests/fixtures/browser-tool/${name}`, import.meta.url), 'utf8')).trimEnd()

/** 状态文本用例的表单：文本框、复选框、下拉框（7 个选项）、禁用按钮、链接。 */
const formNodes = (): FakeAXNode[] => [
  axNode(1, 'RootWebArea', 'Demo', { childIds: ['2', '4', '5', '6', '7', '20', '8'] }),
  axNode(2, 'heading', 'Book a trip', { childIds: ['3'] }),
  axNode(3, 'StaticText', 'Book a trip'),
  axNode(4, 'StaticText', 'Pick a city and a date.'),
  axNode(5, 'textbox', 'City', { backendDOMNodeId: 10, value: { value: 'Bern' }, ...axProps(['focusable', true], ['editable', 'plaintext']) }),
  axNode(6, 'checkbox', 'Flexible', { backendDOMNodeId: 11, ...axProps(['focusable', true], ['checked', 'true']) }),
  axNode(7, 'combobox', 'Country', {
    backendDOMNodeId: 12,
    value: { value: 'Austria' },
    childIds: ['30'],
    ...axProps(['focusable', true], ['expanded', false]),
  }),
  axNode(30, 'MenuListPopup', '', {
    childIds: ['31', '32', '33', '34', '35', '36', '37'],
  }),
  ...['Austria', 'Canada', 'Chile', 'Denmark', 'Estonia', 'Finland', 'Greece'].map((name, index) => axNode(31 + index, 'option', name)),
  axNode(20, 'button', 'Unavailable', { backendDOMNodeId: 13, ...axProps(['disabled', true]) }),
  axNode(8, 'link', 'Next page', { backendDOMNodeId: 14, ...axProps(['focusable', true]) }),
]
const FORM_VISIBLE = 'book a trip pick a city and a date. unavailable next page'

describe('bu.state', () => {
  it('每个控件一行，带 id、角色、名称、值与状态；标题、网址、标题行与正文片段在前', async () => {
    const fake = createFakeDebugSession({ url: 'https://a.test/form', title: 'Demo', nodes: formNodes(), visible: FORM_VISIBLE })
    expect(await new PagePerception(fake.session).state(20_000)).toBe(await snapshot('state.txt'))
  })

  it('上次读取之后新出现的控件带 * 标记；已出现过的不带', async () => {
    const nodes = formNodes()
    const fake = createFakeDebugSession({ url: 'https://a.test/form', title: 'Demo', nodes, visible: FORM_VISIBLE })
    const perception = new PagePerception(fake.session)
    await perception.state(20_000)
    nodes[0]!.childIds!.push('9')
    fake.setNodes([...nodes, axNode(9, 'button', 'Search', { backendDOMNodeId: 15, ...axProps(['focusable', true]) })])
    const lines = (await perception.state(20_000)).split('\n')
    expect(lines).toContain('*[15] button "Search"')
    expect(lines).toContain('[14] link "Next page"')
  })

  it('同进程子框架的控件并入状态文本，前面写出框架网址', async () => {
    const fake = createFakeDebugSession({
      title: 'Outer',
      nodes: page(button(21, 'Outer')),
      frames: [{ id: 'f1', url: 'https://a.test/inner', nodes: page(button(31, 'Inner')) }],
    })
    expect(await new PagePerception(fake.session).state(20_000)).toBe(
      ['[state] Outer | https://a.test/', '[21] button "Outer"', '--- frame https://a.test/inner ---', '[31] button "Inner"', '[/state]'].join('\n'),
    )
  })

  it('主机名与顶层网页不同的 iframe 只写一行 [iframe <主机名>]，不读其内容，也不读它里面嵌套的框架', async () => {
    const fake = createFakeDebugSession({
      url: 'https://a.test/',
      title: 'Outer',
      nodes: page(button(21, 'Outer')),
      frames: [
        {
          id: 'sub',
          url: 'https://login.a.test/form',
          nodes: page(button(31, 'Secret')),
          children: [{ id: 'deep', url: 'https://a.test/x', nodes: page(button(41, 'Deep')) }],
        },
        { id: 'blank', url: 'about:blank', nodes: page(button(51, 'Blank')) },
      ],
    })
    expect(await new PagePerception(fake.session).state(20_000)).toBe(
      ['[state] Outer | https://a.test/', '[21] button "Outer"', '[iframe login.a.test]', '--- frame about:blank ---', '[51] button "Blank"', '[/state]'].join(
        '\n',
      ),
    )
    expect(fake.sent.filter((command) => command.method === 'Accessibility.getFullAXTree').map((command) => command.params?.frameId)).not.toContain('sub')
  })

  it('超过长度上限时保留开头与结尾，中间注明删去了几行', async () => {
    const links = Array.from({ length: 100 }, (_, index) =>
      axNode(100 + index, 'link', `Item ${String(index).padStart(3, '0')}`, { backendDOMNodeId: 1000 + index, ...axProps(['focusable', true]) }),
    )
    const fake = createFakeDebugSession({ title: 'Long', nodes: [axNode(1, 'RootWebArea', 'Long', { childIds: links.map((link) => link.nodeId) }), ...links] })
    const lines = (await new PagePerception(fake.session).state(1000)).split('\n')
    // 每行 22 个字符加换行：开头 800 字符放 34 行，结尾 200 字符放 8 行。
    expect(lines[0]).toBe('[state] Long | https://a.test/')
    expect(lines[1]).toBe('[1000] link "Item 000"')
    expect(lines[34]).toBe('[1033] link "Item 033"')
    expect(lines[35]).toBe('... 58 lines cut here (bu.state(50000) or page.evaluate)')
    expect(lines[36]).toBe('[1092] link "Item 092"')
    expect(lines.at(-2)).toBe('[1099] link "Item 099"')
    expect(lines.at(-1)).toBe('[/state]')
  })
})

const button = (id: number, name: string, role = 'button') => axNode(id, role, name, { backendDOMNodeId: id, ...axProps(['focusable', true]) })
const page = (...controls: FakeAXNode[]) => [axNode(1, 'RootWebArea', 'P', { childIds: controls.map((control) => control.nodeId) }), ...controls]
const receipts = async () => (await snapshot('receipts.txt')).split('\n')

describe('bu.click 与 bu.type 的回执', () => {
  it('目标已脱离页面、禁用、不可见、在视口外或被遮挡时不发出点击，回执说明原因，遮挡时写出遮挡者', async () => {
    const fake = createFakeDebugSession({
      nodes: page(button(21, 'Gone'), button(22, 'Off'), button(23, 'Ghost'), button(24, 'Far'), button(25, 'Buy')),
      elements: {
        21: { fails: 'Target detached' },
        22: { fails: 'Target disabled' },
        23: { fails: 'Target hidden' },
        24: { fails: 'Target outside viewport' },
        25: { coveredBy: 40 },
      },
      coverNodes: [axNode(41, 'dialog', 'Cookies', { backendDOMNodeId: 40 })],
    })
    const perception = new PagePerception(fake.session)
    await perception.state(20_000)
    const results = []
    for (const id of [21, 22, 23, 24, 25]) results.push(await perception.click(id))
    expect(results).toEqual((await receipts()).slice(0, 5))
    expect(fake.inputs()).toEqual([])
  })

  it('动作之后：跳转只报新网址，页面有变化，没有变化', async () => {
    const results: string[] = []
    for (const effect of ['navigate', 'mutate', 'none'] as const) {
      const fake = createFakeDebugSession({ nodes: page(button(26, 'Next', 'link')), effect, navigateTo: 'https://a.test/next' })
      const perception = new PagePerception(fake.session)
      await perception.state(20_000)
      results.push(await perception.click(26))
      expect(fake.inputs().map((input) => input.params?.type)).toEqual(['mouseMoved', 'mousePressed', 'mouseReleased'])
    }
    expect(results).toEqual((await receipts()).slice(5, 8))
  })

  it('bu.type 先用鼠标点击输入框，再全选、插入文本、最后一个字符按键；读回的值写进回执', async () => {
    const fake = createFakeDebugSession({
      nodes: page(axNode(5, 'textbox', 'City', { backendDOMNodeId: 10, ...axProps(['focusable', true], ['editable', 'plaintext']) })),
      elements: { 10: { value: 'Zurich' } },
      effect: 'mutate',
    })
    const perception = new PagePerception(fake.session)
    await perception.state(20_000)
    expect(await perception.type(10, 'Zurich')).toBe((await receipts())[8])
    expect(fake.inputs().map((input) => [input.method, input.params?.type, input.params?.text])).toEqual([
      ['Input.dispatchMouseEvent', 'mouseMoved', undefined],
      ['Input.dispatchMouseEvent', 'mousePressed', undefined],
      ['Input.dispatchMouseEvent', 'mouseReleased', undefined],
      ['Input.dispatchKeyEvent', 'rawKeyDown', undefined],
      ['Input.dispatchKeyEvent', 'keyUp', undefined],
      ['Input.insertText', undefined, 'Zuric'],
      ['Input.dispatchKeyEvent', 'keyDown', 'h'],
      ['Input.dispatchKeyEvent', 'keyUp', undefined],
    ])
  })

  it('目标是密码框时 bu.type 不发出任何输入事件，以给模型的提示失败', async () => {
    const fake = createFakeDebugSession({
      nodes: page(axNode(5, 'textbox', 'Password', { backendDOMNodeId: 10, ...axProps(['focusable', true]) })),
      elements: { 10: { type: 'password' } },
    })
    const perception = new PagePerception(fake.session)
    await perception.state(20_000)
    const failure = await perception.type(10, 'test-value').catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(PerceptionError)
    expect(failure).toMatchObject({ code: 'password-field', message: 'This field is a password input. Ask the user to type it in the browser panel.' })
    expect(fake.inputs()).toEqual([])
  })

  it('bu.type 的目标是外层容器、点击后焦点落进它内部的密码框时同样拒绝，不插入文字', async () => {
    const fake = createFakeDebugSession({
      nodes: page(axNode(5, 'group', 'Sign in', { backendDOMNodeId: 10, ...axProps(['focusable', true]) })),
      elements: { 10: { tag: 'DIV', type: '' } },
      focused: 'password',
    })
    const perception = new PagePerception(fake.session)
    await perception.state(20_000)
    await expect(perception.type(10, 'test-value')).rejects.toMatchObject({ code: 'password-field' })
    expect(fake.inputs().filter((command) => command.method !== 'Input.dispatchMouseEvent')).toEqual([])
  })

  it('焦点所在框架由调用方读取时（跨站 iframe）按它判断密码框', async () => {
    const fake = createFakeDebugSession({ nodes: page(), focused: '' })
    const perception = new PagePerception(fake.session, { focusedType: async () => 'password' })
    await expect(perception.typeText('test-value')).rejects.toMatchObject({ code: 'password-field' })
    expect(fake.inputs()).toEqual([])
  })

  it('id 已失效（页面跳转或元素已删除）时明确报错并提示重新读取状态，不发出输入事件', async () => {
    const fake = createFakeDebugSession({ nodes: page(button(26, 'Next', 'link')), gone: [26] })
    const perception = new PagePerception(fake.session)
    await perception.state(20_000)
    for (const action of [() => perception.click(26), () => perception.type(26, 'x')])
      await expect(action()).rejects.toMatchObject({ code: 'invalid-argument', message: 'Element [26] is no longer on the page. Call bu.state() again.' })
    expect(fake.inputs()).toEqual([])
  })
})
