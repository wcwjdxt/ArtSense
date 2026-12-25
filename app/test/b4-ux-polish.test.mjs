import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import zlib from 'node:zlib'
import http from 'node:http'
import {fileURLToPath} from 'node:url'
import {base, handler} from '../index.js'
import {createFeature as createAdminFeature} from '../lib/v2-admin.mjs'
import {createService, createOnboardingTools, inferComfyFromStats, isLoopbackComfyUrl, readComfyConfig, resolveComfyUrl, writeComfyConfig} from '../service.js'
import {readPngTextsFromBuffer} from '../lib/pngmeta.mjs'
import {removeTreeSync} from '../lib/fs-remove.mjs'
import {readEntry} from '../engine/workflow.js'
import {loadUi, textOf, findAll} from './ui-harness.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const APP_ROOT = path.resolve(HERE, '..')
const REPO_ROOT = path.resolve(APP_ROOT, '..')
const readText = file => fs.readFileSync(file, 'utf8')
const repoFile = (...parts) => path.join(REPO_ROOT, ...parts)
const uiFile = name => path.join(APP_ROOT, 'ui', name)

/**
 * 这些用例不再「抽函数体 + 假依赖 eval」：直接把真实的 app/ui/c2-api.js、
 * c2-shell.js、c2-controls.js 载进 node:vm（最小 window/document/localStorage
 * 影子），调用真实实现（真实 safeError、真实状态机、真实渲染函数）。
 */
const ui = loadUi({controls: true})
const API = ui.U.__test
const SHELL = ui.C2Shell.__test

const shellSource = readText(uiFile('c2-shell.js'))
const controlsSource = readText(uiFile('c2-controls.js'))
const bridgeSource = readText(uiFile('c2-bridge.js'))

/** 把真实的 c2-manage.js 载进同一个 vm 上下文（设置/资源页真实渲染）。 */
let manageCache = null
function loadManage() {
  if (manageCache) return manageCache
  vm.runInContext(readText(uiFile('c2-manage.js')), ui.context, {filename: 'c2-manage.js'})
  manageCache = ui.window.C2Manage
  return manageCache
}

test('失败任务不占版本号：版本号只统计真正出图的记录', () => {
  const versionNumber = SHELL.versionNumber
  const items = [
    {id: 'v3', src: 'image?id=img-3'},
    {id: 'failed-1', failed: true},
    {id: 'v2', src: 'image?id=img-2'},
    {id: 'failed-0', failed: true},
    {id: 'v1', src: 'image?id=img-1'},
  ]
  // 最新一条是 v3（首页），失败项不编号，v2/v1 依次递减。
  assert.equal(versionNumber(items, 0), 3)
  // 失败项本身不占号：它所在位置的计数只等于其后仍有的成品数量。
  assert.equal(versionNumber(items, 1), 2, '失败项不额外占号')
  assert.equal(versionNumber(items, 2), 2)
  assert.equal(versionNumber(items, 4), 1)
  assert.equal(versionNumber(items, -1), 0)
  assert.equal(versionNumber([], 0), 0)
})

test('版本号在全部失败时不会造出 v1', () => {
  const items = [{id: 'a', failed: true}, {id: 'b', failed: true}]
  assert.equal(SHELL.versionNumber(items, 0), 0)
  assert.equal(SHELL.versionNumber(items, 1), 0)
  // 只有失败卡的占位（失败 + 无图 + 无 imageId）同样不编号。
  assert.equal(SHELL.versionNumber([{id: 'x', imageId: ''}, {id: 'y'}], 0), 0)
  // 真实成品：有 src 或 imageId 才算，且失败标记优先。
  assert.equal(SHELL.versionNumber([{id: 'x', imageId: 'img-9'}], 0), 1)
  assert.equal(SHELL.versionNumber([{id: 'x', imageId: 'img-9', failed: true}], 0), 0)
})

test('运行中的无图任务不出失败卡，只有真正的失败才有卡片', () => {
  // 排队 / 运行中（没有 end、没有 error、没有图）：绝不能出失败卡。
  const running = API.itemFromJob({id: 'job-run', stage: '运行中', prompt: '雪山'}, null, -1)
  assert.equal(running.failed, false)
  assert.equal(running.uncertain, false)
  assert.equal(running.failure, null)
  assert.equal(API.jobFailure({id: 'job-run', stage: '运行中', prompt: '雪山'}, null), null)
  // 有 error 但任务还没结束（无 end）也仍是 pending：这是 B-05 的误判来源。
  assert.equal(API.jobFailure({id: 'job-q', stage: '排队中', error: '仍在重试'}, null), null)

  // 终态 + 非空 error + 无图：失败卡。
  const failed = API.itemFromJob({id: 'job-fail', end: Date.now(), error: '无法连接 ComfyUI', prompt: '雪山'}, null, -1)
  assert.equal(failed.failed, true)
  assert.equal(failed.failure.title, '生成失败')
  assert.match(failed.failure.reason, /ComfyUI/)
  assert.match(failed.failure.advice, /首次启动自检/)

  // 终态有 error 但已有可用图：不算失败。
  const done = API.itemFromJob({id: 'job-done', end: Date.now(), error: '部分失败', prompt: '雪山'}, {image_id: 'img-1'}, 0)
  assert.equal(done.failed, false)
  assert.equal(done.failure, null)
  assert.equal(API.jobFailure({id: 'job-done', end: Date.now(), error: '部分失败'}, {image_id: 'img-1'}), null)
})

test('失败卡在真实渲染里写出原因与处理办法，并给出重试入口', () => {
  const item = API.normalizeItem(API.itemFromJob(
    {id: 'job-fail-render', end: Date.now(), error: '无法连接 ComfyUI，服务未就绪', prompt: '雪山'},
    null,
    -1,
  ), ui.S)
  ui.S.items = [item]
  ui.S.active = item.id
  ui.S.image = ''
  SHELL.renderViewerBody([item], item, 0, null)
  const body = ui.element('viewerBody')
  const html = String(body.innerHTML)
  assert.match(html, /data-viewer-failure/, '失败卡必须有 data-viewer-failure 标记')
  assert.match(html, /生成失败/)
  assert.match(html, /原因<\/span>/)
  assert.match(html, /处理办法<\/span>/)
  assert.match(html, /data-action="retry-failed"/)
  assert.match(html, /首次启动自检/, 'ComfyUI 类失败要指向自检面板')
  // 绝不能把失败记录写成"仍在处理/待核对"。
  assert.doesNotMatch(html, /该记录可能仍在处理/)
  assert.doesNotMatch(html, /待核对/)
})

test('失败信息由任务错误生成，并按原因给出对应处理办法', () => {
  // 真实 safeError：空串会返回非空兜底文案，所以判定必须先看终态。
  assert.equal(API.safeError(''), '请求未完成，请稍后重试')
  const jobFailure = API.jobFailure

  const serviceFailure = jobFailure({error: '无法连接 ComfyUI，服务未就绪', end: Date.now()}, null)
  assert.equal(serviceFailure.title, '生成失败')
  assert.match(serviceFailure.reason, /ComfyUI/)
  assert.match(serviceFailure.advice, /首次启动自检/)

  const modelFailure = jobFailure({error: '缺少模型 moss_image_8_steps_lora.safetensors', end: Date.now()}, null)
  assert.match(modelFailure.advice, /重新扫描模型/)

  const promptFailure = jobFailure({error: '提示词内容过长', end: Date.now()}, null)
  assert.match(promptFailure.advice, /调整需求/)

  const timeoutFailure = jobFailure({error: '网络超时', end: Date.now()}, null)
  assert.match(timeoutFailure.advice, /稍等片刻/)

  // 成功任务与"有 error 但已有图"都返回 null，不误报失败。
  assert.equal(jobFailure({error: '', end: Date.now()}, null), null)
  assert.equal(jobFailure({}, null), null)
  assert.equal(jobFailure({error: 'x', end: Date.now()}, {image_id: 'abc'}), null)
  assert.equal(jobFailure(null, null), null)
  // 关键回归：真实 safeError('') 是非空的，但排队/运行中仍然不能出失败卡。
  assert.equal(jobFailure({error: ''}, null), null)
  assert.equal(jobFailure({error: undefined, stage: '排队中'}, null), null)
})

test('缩略图与失败标记接线：失败项显示「生成失败」而不是「图片不可用」', () => {
  const thumbImage = SHELL.thumbImage
  assert.match(thumbImage({src: '', failed: true}), /is-failed/)
  assert.match(thumbImage({src: '', failed: true}), /生成失败/)
  assert.match(thumbImage({src: ''}), /图片不可用/)
  // 待核对单独标记，不混进失败。
  const review = thumbImage({src: '', uncertain: true})
  assert.match(review, /待核对/)
  assert.doesNotMatch(review, /生成失败/)
  // 有图时正常出 img。
  assert.match(thumbImage({src: 'image?id=img-1'}), /<img /)
})

test('空状态引导：未扫模型给入口与预置工作流计数，模型列表给扫描/清筛选', () => {
  assert.match(shellSource, /去资源库扫描模型/)
  assert.match(shellSource, /action === "open-resources"/)
  assert.match(shellSource, /内置 " \+ presetCount \+ " 个预置工作流/)

  assert.match(controlsSource, /data-ct-action="open-resources"/)
  assert.match(controlsSource, /data-ct-action="clear-model-filter"/)
  assert.match(controlsSource, /内置 " \+ presetCount \+ " 个预置工作流/)
  assert.match(controlsSource, /action === "open-resources"/)
  assert.match(controlsSource, /action === "clear-model-filter"/)
  assert.match(controlsSource, /ct-empty-primary/)
})

test('检查服务失败显式弹窗，而不是只在悬停提示里', () => {
  assert.match(bridgeSource, /function serviceDialog\(/)
  assert.match(bridgeSource, /role', 'dialog'/)
  assert.match(bridgeSource, /ComfyUI 还没有连接/)
  assert.match(bridgeSource, /启动 ComfyUI 失败/)
  assert.match(bridgeSource, /暂时连不上本机服务/)
  assert.match(bridgeSource, /打开首次自检/)
  const css = readText(uiFile('c2-bridge.css'))
  assert.match(css, /\.cb-service-dialog/)
  assert.match(css, /\.c-viewer-failure/)
})

test('创作页默认精简：需求 + 画幅 + 生成，其余收进「高级」', () => {
  // 断言真实 render() 的输出：一级只有需求卡与画幅卡，「高级」折叠包住其余卡片。
  const html = ui.C2Controls.render()
  const advancedAt = html.indexOf('data-ct-details="advanced"')
  assert.ok(advancedAt > 0, '必须渲染「高级」折叠区')
  assert.ok(html.indexOf('ct-prompt-card') < advancedAt, '需求卡在「高级」之外')
  assert.ok(html.indexOf('ct-quick-card') < advancedAt, '画幅卡在「高级」之外')
  const advancedBlock = html.slice(advancedAt)
  assert.match(advancedBlock, /ct-advanced-body/)
  for (const card of ['ct-ai-card', 'data-ct-details="strategy"', 'data-ct-details="model"', 'data-ct-details="manual"']) {
    assert.ok(advancedBlock.includes(card), `${card} 应位于「高级」内部渲染`)
    assert.ok(html.indexOf(card) === advancedAt + advancedBlock.indexOf(card), `${card} 不应在「高级」之外再出现`)
  }
})

test('模型卡片展示真实识别架构名，识别不到时说明原因', () => {
  // 真实 renderModel()：有 family 写架构名，unknown/空写「待识别」。
  ui.S.models = [
    {id: 'b1', kind: 'base', name: 'krea2-v1.safetensors', family: 'krea2', available: true},
    {id: 'b2', kind: 'base', name: 'mystery.safetensors', family: 'unknown', available: true},
  ]
  ui.S.profiles = []
  ui.S.base = 'krea2-v1.safetensors'
  ui.S.c2 = Object.assign({}, ui.S.c2, {baseMode: '手动', family: '自动'})
  const html = ui.C2Controls.render()
  assert.match(html, /架构：Krea2/, '识别到架构时必须展示真实架构名')
  assert.match(html, /架构：待识别（扫描模型后自动判断）/, '识别不到时必须说明原因')
})

test('红色「归档移除」收进卡片「更多」菜单', async () => {
  const manage = loadManage()
  const item = {
    id: 'm1', kind: 'lora', name: 'style.safetensors', family: 'krea2',
    fingerprint: 'abcdef0123456789', available: true, managed: true, referencedBy: [], metadata: {},
  }
  ui.installApi((route, body) => {
    if (route === 'v2-admin' && body && body.action === 'state') {
      return {manifest: {summary: {byKind: {base: 1, lora: 1, workflow: 2, skill: 0}, digest: 'ffff'}, items: [item]}, plans: [], removed: [], inboxCount: 0}
    }
    if (route === 'upscale') return {ok: true}
    return {}
  })
  const host = ui.document.createElement('div')
  await manage.mount(host, 'models', {})
  const panels = findAll(host, node => String(node.className || '').includes('c2m-more-panel'))
  const moreButtons = findAll(host, node => String(node.textContent || '').trim() === '更多')
  assert.equal(panels.length >= 1, true, '卡片必须渲染「更多」折叠面板')
  assert.equal(moreButtons.length >= 1, true, '卡片主操作行必须有「更多」按钮')
  // 致命操作默认隐藏，只在「更多」里；展开后才出现「归档移除」。
  assert.equal(panels[0].hidden, true, '「更多」面板默认收起')
  assert.equal(moreButtons[0].getAttribute('aria-expanded'), 'false')
  assert.match(textOf(panels[0]), /归档移除/)
  // button() 把 handler 包进 Promise.resolve().then(...)，所以要等一个微任务。
  await moreButtons[0].onclick()
  await Promise.resolve()
  assert.equal(panels[0].hidden, false, '点「更多」后展开')
  assert.equal(moreButtons[0].getAttribute('aria-expanded'), 'true')
  // 主操作行里不能直接出现「归档移除」。
  const actionsRow = findAll(host, node => String(node.className || '').includes('c2m-card-actions'))[0]
  assert.ok(actionsRow, '卡片必须有主操作行')
  assert.doesNotMatch(textOf(actionsRow), /归档移除/, '红色「归档移除」不能平铺在主操作行')
  assert.match(textOf(actionsRow), /更多/)
  const css = readText(uiFile('c2-manage.css'))
  assert.match(css, /\.c2m-more-panel/)
})

test('界面文案去工程化：开发术语已替换为可读中文', () => {
  const files = ['c2-api.js', 'c2-shell.js', 'c2-controls.js', 'c2-manage.js', 'c2-gallery.js', 'c2-lab.js']
  const jargon = ['骨干', '共用参数策略', '内容指纹', '预检', '受信', '原生 C2', '槽位']
  for (const file of files) {
    const text = readText(uiFile(file))
    for (const word of jargon) {
      assert.ok(!text.includes(word), `${file} 仍包含开发术语「${word}」`)
    }
  }
})

test('版本与文档：发布版本 1.2.1 且 README 覆盖新特性', () => {
  const plugin = JSON.parse(readText(repoFile('plugin.json')))
  assert.equal(plugin.version, '1.2.1')
  const server = readText(repoFile('server', 'mcp-server.mjs'))
  assert.match(server, /version: '1\.2\.1'/)

  const readme = readText(repoFile('README.md'))
  assert.match(readme, /失败任务直接出现在画布上/)
  assert.match(readme, /不占用 v1\/v2\/v3 版本号/)
  assert.match(readme, /统一收进「\*\*高级\*\*」/)
  assert.match(readme, /4x-UltraSharp/)
  assert.match(readme, /ARTSENSE_DATA_DIR/)
  assert.match(readme, /COMFYUI_START_CMD/)
})

test('无隐私残留：界面与 README 不含本机绝对路径或密钥', () => {
  const targets = [
    uiFile('c2-api.js'), uiFile('c2-shell.js'), uiFile('c2-controls.js'),
    uiFile('c2-manage.js'), uiFile('c2-bridge.js'), uiFile('c2-gallery.js'),
    uiFile('c2-lab.js'), uiFile('c2-upscale.js'), uiFile('c2.html'),
    repoFile('README.md'), repoFile('plugin.json'),
  ]
  const allowlist = [
    /D:\\{1,2}ComfyUI\\{1,2}models\\{1,2}checkpoints/, // 输入框占位示例
    /D:\\{1,2}ComfyUI\\{1,2}models\\{1,2}lora/,
    /E:\\{1,2}作品库/,
    /D:\\{1,2}ComfyUI\\{1,2}run\.bat/, // COMFYUI_START_CMD 示例
    /C:\/Windows/,
    /https?:\/\//,
  ]
  for (const file of targets) {
    const lines = readText(file).split(/\r?\n/)
    for (const [index, line] of lines.entries()) {
      if (!/[A-Za-z]:[\\/]/.test(line)) continue
      if (allowlist.some(pattern => pattern.test(line))) continue
      assert.fail(`${path.basename(file)}:${index + 1} 含疑似本机绝对路径：${line.trim().slice(0, 120)}`)
    }
  }
  const secret = /(?:api[_-]?key|token|secret)\s*[:=]\s*['"][A-Za-z0-9_-]{16,}['"]/i
  for (const file of targets) {
    assert.doesNotMatch(readText(file), secret, `${path.basename(file)} 含疑似密钥`)
  }
})

function buildTestPng(textEntries = []) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  const crcTable = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    crcTable[n] = c >>> 0
  }
  const chunk = (type, data) => {
    const t = Buffer.from(type, 'ascii')
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length, 0)
    const body = Buffer.concat([t, data])
    let c = 0xffffffff
    for (let i = 0; i < body.length; i += 1) c = crcTable[(c ^ body[i]) & 0xff] ^ (c >>> 8)
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE((c ^ 0xffffffff) >>> 0, 0)
    return Buffer.concat([len, body, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(1, 0)
  ihdr.writeUInt32BE(1, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const idat = zlib.deflateSync(Buffer.from([0, 255, 255, 255]))
  const textChunks = textEntries.map(([key, value]) => chunk('tEXt', Buffer.concat([Buffer.from(key, 'latin1'), Buffer.from([0]), Buffer.from(value, 'utf8')])))
  return Buffer.concat([sig, chunk('IHDR', ihdr), ...textChunks, chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))])
}

test('收件箱支持 ComfyUI PNG 原图自动提取工作流并拒绝无工作流普通 PNG', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'artsense-png-inbox-'))
  t.after(() => removeTreeSync(root, {force: true}))
  const workflowsDir = path.join(root, 'workflows')
  fs.mkdirSync(workflowsDir, {recursive: true})
  const admin = createAdminFeature({root, workflows: workflowsDir})

  const sampleWorkflow = {
    '1': {class_type: 'CheckpointLoaderSimple', inputs: {ckpt_name: 'demo.safetensors'}},
    '2': {class_type: 'CLIPTextEncode', inputs: {text: 'a cat', clip: ['1', 1]}},
    '3': {class_type: 'CLIPTextEncode', inputs: {text: '', clip: ['1', 1]}},
    '4': {class_type: 'EmptyLatentImage', inputs: {width: 512, height: 512, batch_size: 1}},
    '5': {class_type: 'KSampler', inputs: {model: ['1', 0], positive: ['2', 0], negative: ['3', 0], latent_image: ['4', 0], seed: 1, steps: 20, cfg: 7, sampler_name: 'euler', scheduler: 'normal', denoise: 1}},
    '6': {class_type: 'VAEDecode', inputs: {samples: ['5', 0], vae: ['1', 2]}},
    '7': {class_type: 'SaveImage', inputs: {images: ['6', 0], filename_prefix: 'test'}},
  }
  const comfyPng = buildTestPng([['prompt', JSON.stringify(sampleWorkflow)]])
  const plainPng = buildTestPng([])

  await assert.rejects(
    () => admin.handle({action: 'upload-inbox', name: 'plain.png', content: plainPng.toString('base64'), encoding: 'base64'}),
    /不含 ComfyUI 工作流信息/,
  )

  const uploaded = await admin.handle({
    action: 'upload-inbox',
    name: 'comfy-demo.png',
    content: comfyPng.toString('base64'),
    encoding: 'base64',
  })
  assert.equal(uploaded.ok, true)
  assert.equal(uploaded.item?.detected, 'workflow')
  assert.equal(uploaded.item?.supported, true)

  const planned = await admin.handle({
    action: 'plan-import',
    sourceId: uploaded.item.id,
    category: 'workflow',
    name: 'from-png-demo',
    onConflict: 'reject',
  })
  assert.equal(planned.ok, true)
  const applied = await admin.handle({action: 'apply-plan', planId: planned.plan.id, confirmed: true})
  assert.equal(applied.ok, true)
  const installed = readEntry(workflowsDir, 'from-png-demo')
  assert.ok(installed && installed.workflow['5']?.class_type === 'KSampler')

  // AI 决策参考栏不再回落到硬编码深黑色 #1b1d22
  const controlsCss = readText(uiFile('c2-controls.css'))
  assert.doesNotMatch(controlsCss, /--surface-2,\s*#1b1d22/)
})

test('ComfyUI 自动识别记忆与网页启动配置生效，且原地引导文案已接线', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'artsense-comfy-cfg-'))
  t.after(() => removeTreeSync(root, {force: true}))

  // 模拟秋叶整合包结构：root/python/python.exe + root/ComfyUI/main.py
  const fakeAki = path.join(root, 'aki')
  const py = path.join(fakeAki, 'python', 'python.exe')
  const main = path.join(fakeAki, 'ComfyUI', 'main.py')
  fs.mkdirSync(path.dirname(py), {recursive: true})
  fs.mkdirSync(path.dirname(main), {recursive: true})
  fs.writeFileSync(py, '')
  fs.writeFileSync(main, '')

  const inferred = inferComfyFromStats({system: {argv: [main, '--port', '8188']}})
  assert.equal(inferred?.root, fakeAki)
  assert.equal(inferred?.startCmd, '')

  // 写入 comfy-config.json 后，即使没有环境变量也能识别为可启动
  writeComfyConfig(root, {root: fakeAki, startCmd: '', source: 'auto'})
  assert.equal(readComfyConfig(root).root, fakeAki)
  const svc = createService({
    baseUrl: 'http://127.0.0.1:8188',
    online: async () => false,
    env: {},
    dataRoot: root,
  })
  const st = await svc.status()
  assert.equal(st.canStart, true)
  assert.equal(st.state, 'stopped')

  // 通过 createOnboardingTools 完整调用 comfyConfigGet / comfyConfigSave / comfyConfigDetect
  const onboarding = createOnboardingTools({
    root,
    service: svc,
    comfyUrl: 'http://127.0.0.1:1',
  })
  const cfg = onboarding.comfyConfigGet()
  assert.equal(cfg.ok, true)
  assert.equal(cfg.baseUrl, 'http://127.0.0.1:1')
  assert.equal(cfg.local, true)
  assert.equal(cfg.root, fakeAki)
  const savedCfg = onboarding.comfyConfigSave({root: fakeAki, startCmd: ''})
  assert.equal(savedCfg.ok, true)
  assert.equal(savedCfg.source, 'manual')
  await assert.rejects(() => onboarding.comfyConfigDetect(), /未检测到运行中的本机 ComfyUI/)

  // 原地引导提示已接线到设置/资源库/作品库
  const manageSrc = readText(uiFile('c2-manage.js'))
  assert.match(manageSrc, /ComfyUI 启动配置/)
  assert.match(manageSrc, /从运行中的 ComfyUI 自动识别/)
  assert.match(manageSrc, /非预置架构模型/)
  const gallerySrc = readText(uiFile('c2-gallery.js'))
  assert.match(gallerySrc, /去添加作品目录/)
  assert.match(gallerySrc, /function openPanel\(id, options\)/)
})

test('安全加固与边界校验：PNG 解压炸弹、文件名清洗、深嵌套、ComfyUI 推断与目录校验', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'artsense-hardening-'))
  t.after(() => removeTreeSync(root, {force: true}))

  // 构造带自定义 chunk 的最小合法 PNG
  const crcTable = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    crcTable[n] = c >>> 0
  }
  const crc32 = buf => {
    let c = 0xffffffff
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  const chunk = (type, data) => {
    const out = Buffer.alloc(12 + data.length)
    out.writeUInt32BE(data.length, 0)
    out.write(type, 4, 4, 'ascii')
    data.copy(out, 8)
    out.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, 'ascii'), data])), 8 + data.length)
    return out
  }
  const makePng = extraChunks => {
    const ihdr = Buffer.alloc(13)
    ihdr.writeUInt32BE(1, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 2
    const idat = zlib.deflateSync(Buffer.from([0, 0, 0, 0]))
    return Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk('IHDR', ihdr),
      ...extraChunks,
      chunk('IDAT', idat),
      chunk('IEND', Buffer.alloc(0)),
    ])
  }

  // H1: zTXt 合法提取 + 解压炸弹拦截 + 无关 keyword 巨型压缩块跳过
  const validPrompt = JSON.stringify({'1': {class_type: 'KSampler', inputs: {steps: 10}}})
  const ztxtGood = chunk('zTXt', Buffer.concat([Buffer.from('prompt\0', 'latin1'), Buffer.from([0]), zlib.deflateSync(Buffer.from(validPrompt, 'utf8'))]))
  const itxtGood = chunk('iTXt', Buffer.concat([Buffer.from('prompt\0', 'latin1'), Buffer.from([1, 0, 0, 0]), zlib.deflateSync(Buffer.from(validPrompt, 'utf8'))]))
  assert.equal(readPngTextsFromBuffer(makePng([ztxtGood]), {keywords: ['prompt']}).get('prompt'), validPrompt)
  assert.equal(readPngTextsFromBuffer(makePng([itxtGood]), {keywords: ['prompt']}).get('prompt'), validPrompt)

  const bombPayload = zlib.deflateSync(Buffer.alloc(10 * 1024 * 1024, 0x41))
  const bombPrompt = chunk('zTXt', Buffer.concat([Buffer.from('prompt\0', 'latin1'), Buffer.from([0]), bombPayload]))
  assert.throws(
    () => readPngTextsFromBuffer(makePng([bombPrompt]), {keywords: ['prompt'], maxOutputLength: 1024 * 1024}),
    /超过安全上限/,
  )
  // 无关 keyword 的巨型压缩块在 keywords 过滤下直接跳过，不触发解压
  const bombOther = chunk('zTXt', Buffer.concat([Buffer.from('other\0', 'latin1'), Buffer.from([0]), bombPayload]))
  const skippedMap = readPngTextsFromBuffer(makePng([bombOther, ztxtGood]), {keywords: ['prompt'], maxOutputLength: 1024 * 1024})
  assert.equal(skippedMap.get('prompt'), validPrompt)
  assert.equal(skippedMap.has('other'), false)

  // M6/M8/L2: 文件名保留字、非法字符、非法 encoding、UI JSON 预检、深嵌套防护、PNG 计划移除提示
  const admin = createAdminFeature({root, workflows: path.join(root, 'workflows')})
  await assert.rejects(() => admin.handle({action: 'upload-inbox', name: 'CON.json', content: validPrompt}), /保留名称/)
  await assert.rejects(() => admin.handle({action: 'upload-inbox', name: 'bad|name.json', content: validPrompt}), /不安全字符/)
  await assert.rejects(() => admin.handle({action: 'upload-inbox', name: 'ok.json', content: validPrompt, encoding: 'hex'}), /不支持的上传编码/)
  await assert.rejects(
    () => admin.handle({action: 'upload-inbox', name: 'ui.json', content: JSON.stringify({nodes: [], links: []})}),
    /Export \(API\)/,
  )
  await assert.rejects(
    () => admin.handle({action: 'upload-inbox', name: 'empty-ct.json', content: JSON.stringify({'1': {class_type: ' ', inputs: {}}})}),
    /API 格式/,
  )
  await assert.rejects(
    () => admin.handle({action: 'upload-inbox', name: 'arr-in.json', content: JSON.stringify({'1': {class_type: 'KSampler', inputs: []}})}),
    /API 格式/,
  )
  let deep = {}
  let cur = deep
  for (let i = 0; i < 80; i++) { cur.next = {}; cur = cur.next }
  await assert.rejects(
    () => admin.handle({action: 'upload-inbox', name: 'deep.json', content: JSON.stringify({'1': {class_type: 'KSampler', inputs: deep}})}),
    /嵌套层数超过上限/,
  )
  const uploadedPng = await admin.handle({
    action: 'upload-inbox',
    name: 'ztxt-flow.png',
    content: makePng([ztxtGood]).toString('base64'),
    encoding: 'base64',
  })
  const pngPlan = await admin.handle({
    action: 'plan-import',
    sourceId: uploadedPng.item.id,
    category: 'workflow',
    name: 'ztxt-flow',
    onConflict: 'version',
  })
  assert.ok(pngPlan.plan.preview.some(line => line.includes('PNG 原图将被移除')))

  // M3/M4/L4/L6: 非字符串配置拒绝、不存在目录拒绝、相对路径与 venv 推断、URL 清洗
  assert.throws(() => writeComfyConfig(root, {root: ['a'], startCmd: ''}), /必须是字符串/)
  assert.throws(() => writeComfyConfig(root, {root: '', startCmd: {a: 1}}), /必须是字符串/)
  assert.throws(() => writeComfyConfig(root, {root: path.join(root, 'does-not-exist'), startCmd: '', source: 'manual'}), /不存在或不是文件夹/)
  assert.deepEqual(readComfyConfig(''), {root: '', startCmd: '', source: '', detectedAt: ''})
  assert.equal(resolveComfyUrl('http://127.0.0.1:8188/?foo=bar#hash'), 'http://127.0.0.1:8188')
  assert.equal(isLoopbackComfyUrl('not-a-url'), false)

  assert.equal(inferComfyFromStats({system: {argv: ['main.py']}})?.error, 'relative_main')
  if (process.platform === 'win32') {
    const venvDir = path.join(root, 'comfy-venv')
    const venvMain = path.join(venvDir, 'main.py')
    const venvPy = path.join(venvDir, 'venv', 'Scripts', 'python.exe')
    fs.mkdirSync(path.dirname(venvPy), {recursive: true})
    fs.writeFileSync(venvMain, '')
    fs.writeFileSync(venvPy, '')
    const venvInferred = inferComfyFromStats({system: {argv: [venvMain]}})
    assert.ok(venvInferred?.startCmd?.includes('--disable-auto-launch'))
    assert.equal(venvInferred?.startCmd?.includes('--windows-standalone-build'), false)

    const embParent = path.join(root, 'portable')
    const embMain = path.join(embParent, 'ComfyUI', 'main.py')
    const embPy = path.join(embParent, 'python_embeded', 'python.exe')
    fs.mkdirSync(path.dirname(embMain), {recursive: true})
    fs.mkdirSync(path.dirname(embPy), {recursive: true})
    fs.writeFileSync(embMain, '')
    fs.writeFileSync(embPy, '')
    const embInferred = inferComfyFromStats({system: {argv: [embMain]}})
    assert.ok(embInferred?.startCmd?.includes('--windows-standalone-build'))
  }

  // 动态重建与 HTTP 405 / 413 / 400 边界回归断言
  const cfgSvc = createService({baseUrl: 'http://127.0.0.1:8188', online: async () => false, env: {}, dataRoot: root})
  assert.equal((await cfgSvc.status()).state, 'missing')
  writeComfyConfig(root, {root: '', startCmd: 'python -s main.py', source: 'manual'})
  assert.equal((await cfgSvc.status()).state, 'stopped')
  writeComfyConfig(root, {root: '', startCmd: '', source: 'manual'})
  assert.equal((await cfgSvc.status()).state, 'missing')

  const serve = handler({root, service: cfgSvc}, () => true)
  const srv = http.createServer((req, res) => serve(req, res))
  await new Promise(resolve => srv.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => srv.close(resolve)))
  const port = srv.address().port
  const postRaw = (headers, body) => new Promise((resolve, reject) => {
    const req = http.request({host: '127.0.0.1', port, path: base + 'v2-settings', method: 'POST', headers}, res => {
      let text = ''
      res.setEncoding('utf8')
      res.on('data', chunk => { text += chunk })
      res.on('end', () => resolve({status: res.statusCode, body: text}))
    })
    req.on('error', reject)
    req.end(body)
  })
  const badCt = await postRaw({'x-studio': '1', 'content-type': 'application/jsonx', 'connection': 'close'}, '{}')
  assert.equal(badCt.status, 405)
  const bigBody = ' '.repeat(100000)
  const tooBig = await postRaw({'x-studio': '1', 'content-type': 'application/json', 'content-length': String(bigBody.length), 'connection': 'close'}, bigBody)
  assert.equal(tooBig.status, 413)
  const badJson = await postRaw({'x-studio': '1', 'content-type': 'application/json', 'connection': 'close'}, '{broken')
  assert.equal(badJson.status, 400)
  assert.deepEqual(JSON.parse(badJson.body), {error: '请求 JSON 无效'})
})

test('出图采用 YYYYMMDD_项目名_底模版本_序号 命名，且作品库卡片优先显示干净文件名而非提示词', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'artsense-naming-'))
  t.after(() => removeTreeSync(root, {force: true}))

  const {createSop} = await import('../lib/core.mjs')
  const sop = createSop({workspaceRoot: root, workbenchDir: path.join(root, 'workflows')})
  sop.ensure()
  const outDir = path.join(root, 'renders', 'job-1')
  fs.mkdirSync(outDir, {recursive: true})

  // 构造最小合法 PNG
  const crcTable = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    crcTable[n] = c >>> 0
  }
  const crc32 = buf => {
    let c = 0xffffffff
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  const chunk = (type, data) => {
    const out = Buffer.alloc(12 + data.length)
    out.writeUInt32BE(data.length, 0)
    out.write(type, 4, 4, 'ascii')
    data.copy(out, 8)
    out.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, 'ascii'), data])), 8 + data.length)
    return out
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(1, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 2
  const pngBytes = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(Buffer.from([0, 0, 0, 0]))),
    chunk('IEND', Buffer.alloc(0)),
  ])
  const srcImg = path.join(outDir, 'raw_00001_.png')
  const sidecar = srcImg + '.json'
  fs.writeFileSync(srcImg, pngBytes)
  fs.writeFileSync(sidecar, JSON.stringify({
    createdAt: '2026-12-25T12:00:00.000Z',
    workflowId: 'studio23-krea2',
    prompt: 'cyberpunk anime rain night',
    artifacts: [{path: srcImg}],
  }))

  const rec = sop.recordRun({
    sidecar,
    recipe_id: 'studio-abc1234567',
    project_slug: 'studio',
    project_label: '知\u200b画',
    model_tag: 'Krea2-\u202eAnime',
    verdict: 'pending',
  })
  assert.match(rec.canonical_name, /^\d{8}_知画_Krea2-Anime_01\.png$/)

  // 作品库源码接线：使用 fileName 作为卡片标题，不再把提示词当标题
  const gallerySrc = readText(uiFile('c2-gallery.js'))
  assert.match(gallerySrc, /title: fileName \|\| '作品 ' \+ raw\.id\.slice\(0, 8\)/)
  assert.match(gallerySrc, /title: remote\.fileName \|\| task\.title \|\| remote\.title/)
})
