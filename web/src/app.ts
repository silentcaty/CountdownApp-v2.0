import { call, platform } from './bridge.ts'
import { empty, fresh, getPreferences, history, merge, plans, readState, set, uuid, validate, write,
  type State, type Library } from './data.ts'
import { begin, clock, duration, entry, inspect, issue, pause, presets, schedule, skip,
  type Plan, type Snapshot } from './timer.ts'
import { normalize, reconcile, type Login } from './sync.ts'
import { btn, esc, icon } from './icons.ts'
import { choosePlan, curtain, dateString, desktop, editPlan, header, options, planId,
  records, settings, timer, timeString, toggle, type UI, type Page } from './views.ts'

const $ = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!
const main = $('#main'), dialog = $<HTMLDialogElement>('#dialog'), shade = $('#curtain')
const media = matchMedia('(prefers-color-scheme: dark)')
const ui: UI = { page: 'timer', syncing: false, account: null, error: '', immersive: false, mini: false, days: 7, limit: 25 }
let state: State
let previousPhase = '', previousDay = '', full = false, dismissed = ''
let suspendedDialog = false, resumeOnCancel = false
let backup: Library | undefined
let toastTimeout = 0, syncTimeout = 0
let queue: Promise<unknown> = Promise.resolve()
const sound = new Audio()
const message = (e: unknown) => e instanceof Error ? e.message : '操作失败，请重试'
const prefs = () => getPreferences(state)
const current = () => plans(state)[planId(state)]
const snap = () => state.session ? inspect(state.session, Date.now()) : null
function toast(text: string) {
  const el = $('#toast')
  el.textContent = text
  el.hidden = false
  clearTimeout(toastTimeout)
  toastTimeout = window.setTimeout(() => el.hidden = true, 3500)
}
function report(e: unknown) {
  if (dialog.open) {
    $('#error').textContent = message(e)
    $('#error').hidden = false
  } else toast(message(e))
}
function save(sync = true) {
  const data = JSON.stringify(state)
  queue = queue.then(() => call('store', { data })).catch(() =>
    toast('无法写入本机存储，请立即导出备份并检查磁盘空间'))
  if (sync && state.autoSync && ui.account) {
    clearTimeout(syncTimeout)
    syncTimeout = window.setTimeout(() => void synchronize(false), 8000)
  }
  return queue
}

function applyAppearance() {
  const p = prefs()
  const dark = p.theme === 'system' ? media.matches : p.theme === 'dark'
  const root = document.documentElement
  if (platform === 'android' && root.dataset.dark !== (dark ? 'yes' : 'no'))
    void call('appearance', { dark }).catch(report)
  root.dataset.dark = dark ? 'yes' : 'no'
  root.classList.toggle('plain', !p.scene)
  root.classList.toggle('immersive', ui.immersive)
  root.classList.toggle('mini', ui.mini)
  root.dataset.page = ui.page
  root.dataset.platform = platform
  $<HTMLMetaElement>('meta[name="theme-color"]').content = dark ? '#092630' : '#c0e9de'
}
function render(resetScroll = false) {
  applyAppearance()
  $('#header').innerHTML = header(state, ui)
  const old = main.scrollTop
  const view = snap()
  main.innerHTML = ui.page === 'settings' ? settings(state, ui) :
    ui.page === 'history' ? records(state, ui) : timer(state, ui, view)
  main.scrollTop = resetScroll ? 0 : old
  previousDay = new Date().toDateString()
  paint(view)
}

function paint(view: Snapshot | null) {
  const run = state.session
  if (view && run) {
    const text = clock(view.remaining)
    if (!shade.hidden) $('#break-time').textContent = text
    if (ui.page === 'timer') {
      if ($('#time').textContent !== text) $('#time').textContent = text
      $('#time').classList.toggle('long', text.length > 5)
      if (ui.mini) {
        $('#mini-progress').style.width = view.ratio * 100 + '%'
        document.title = (run.paused ? '已暂停' : view.phase === 'done' ? '专注完成' : text) + ' · Countdown'
        return
      }
      const hint = view.phase === 'done' ? '实际专注 ' + duration(Math.floor(view.focus / 1000)) :
        run.paused ? '计时已暂停' :
          view.phase === 'finish' ? '本轮专注已完成' :
            view.phase === 'break' ? '总计时剩余 ' + clock(view.left) :
              view.next ? clock(view.nextIn) + ' 后小憩' : '预计 ' + timeString(Date.now() + view.left) + ' 结束'
      if ($('#hint').textContent !== hint) $('#hint').textContent = hint
      $('#meter').style.strokeDashoffset = String(963.42 * (1 - view.ratio))
      $('#dot').setAttribute('transform', `rotate(${view.ratio * 300 - 150} 200 200)`)
    }
    const title = view.phase === 'done' ? '专注完成' : (run.paused ? '已暂停 · ' : '') + text
    if (document.title !== title + ' · Countdown') document.title = title + ' · Countdown'
  } else {
    document.title = 'Countdown'
    if (ui.page === 'timer') $('#time').classList.toggle('long', $('#time').textContent!.length > 5)
  }
}

function modal(title: string, body: string, name = '') {
  dialog.innerHTML = `<div class="dialog-head"><h2 id="dialog-title">${esc(title)}</h2>${btn('close', '关闭', 'X')}</div>
    <div class="dialog-body">${body}<p class="error" id="error" role="alert" hidden></p></div>`
  dialog.dataset.name = name
  if (!dialog.open) dialog.showModal()
  dialog.scrollTop = 0
  $('#dialog .dialog-body').scrollTop = 0
  $('#dialog input[autofocus]')?.focus()
}
function close() {
  if (dialog.open) dialog.close()
  suspendedDialog = false
  dialog.innerHTML = ''
  dialog.dataset.name = ''
  if (sound.dataset.preview === 'yes') sound.pause()
  if (resumeOnCancel) {
    resumeOnCancel = false
    if (state.session?.paused) {
      state.session = pause(state.session, Date.now())
      void save(false)
      background()
      render()
    }
  }
}
function confirmAction(title: string, explanation: string, action: string, label: string, value = '') {
  modal(title, `<p>${explanation}</p>
    <div class="actions"><button class="ghost" data-a="close">取消</button>
      <button class="primary" data-a="${action}" data-val="${esc(value)}">${label}</button></div>`)
}
function fullscreen() {
  const active = ui.immersive || (!shade.hidden && prefs().alerts === 'screen')
  if (full === active) return
  full = active
  if (platform !== 'web') void call('screen', { active }).catch(report)
}
function hideCurtain() {
  shade.hidden = true
  shade.innerHTML = ''
  document.body.classList.remove('break-visible')
  main.inert = $('#header').inert = false
  fullscreen()
  if (suspendedDialog) {
    suspendedDialog = false
    dialog.showModal()
  }
}
function selectSound() { return state.useCustom && state.custom ? 'custom' : prefs().sound }
async function play(preview = false) {
  const p = prefs()
  if (!preview && (p.muted || !p.volume || p.alerts === 'quiet' || platform === 'android')) return
  sound.pause()
  sound.dataset.preview = preview ? 'yes' : 'no'
  sound.volume = p.volume / 100
  const key = selectSound()
  try {
    sound.src = key === 'custom' ? await call('audio') : `assets/audio/${key}.${key === '4' ? 'mp3' : 'wav'}`
    await sound.play()
  } catch {
    toast('此音频无法播放，请换一段声音')
  }
}
function background() {
  if (platform === 'web') return
  const run = state.session, view = snap(), p = prefs()
  void call('timer', { phase: view?.phase ?? 'idle', paused: !!run?.paused,
    title: run?.task || run?.plan.name || 'Countdown', sound: selectSound(),
    volume: p.muted || p.alerts === 'quiet' ? 0 : p.volume, quiet: p.alerts === 'quiet',
    events: run ? schedule(run, Date.now()) : [] }).catch(report)
}
function update(now = Date.now(), silent = false) {
  const run = state.session
  if (!run) {
    if (previousDay !== new Date().toDateString()) render()
    return
  }
  const view = inspect(run, now)
  if (view.key !== previousPhase) {
    const old = previousPhase
    previousPhase = view.key
    if (view.completed && !state.library.records['h:' + run.id]) {
      write(state, 'h:' + run.id, entry(run, now))
      void save()
    }
    const rest = view.phase === 'break' || view.phase === 'finish'
    const finished = view.phase === 'done' && !old.startsWith('finish') && run.plan.finish === 0
    if (rest && view.key !== dismissed && prefs().alerts === 'screen' && !run.paused) {
      // Leave the form and its typed values intact underneath a scheduled break.
      if (dialog.open) { suspendedDialog = true; dialog.close() }
      shade.innerHTML = curtain(view.phase)
      shade.hidden = false
      main.inert = $('#header').inert = true
      document.body.classList.add('break-visible')
      fullscreen()
      $('#curtain [data-a="skip"]').focus()
    } else {
      if (!shade.hidden) hideCurtain()
      if (view.phase === 'focus' || view.phase === 'done') sound.pause()
    }
    if (!silent && (rest || finished) && prefs().alerts !== 'quiet') {
      void play()
      if (prefs().alerts === 'window') toast(rest ? '休息一下，放松肩膀、看看远处。' : '专注完成')
      if (desktop && (finished || prefs().alerts === 'window')) {
        void call('notify', { title: rest ? '休息一下' : '专注完成',
          message: rest ? '放松眼睛，看看远处。' : '这次专注已计入记录。' }).catch(report)
      }
    }
    if (view.phase === 'done' && desktop) background()
    render()
  }
  paint(view)
}

function start() {
  const run = state.session
  const plan = run?.plan || current(), task = run?.task ?? state.draft
  state.session = begin(plan, task, Date.now(), uuid())
  previousPhase = ''; dismissed = ''
  ui.page = 'timer'
  update()
  void save(false)
  background()
}
function reset() {
  sound.pause()
  state.session = null
  state.draft = ''
  previousPhase = ''; dismissed = ''
  ui.immersive = false
  hideCurtain()
  close()
  render()
  background()
  void save()
}
function accountDialog() {
  const a = ui.account
  if (a) {
    modal('账号与同步', `<div class="account"><div class="symbol">${icon('CloudCheck', 24)}</div><strong>${esc(a.user)}</strong>
      <small>${esc(a.url)}</small></div>
      <div class="row"><strong>自动同步</strong>${toggle('auto', state.autoSync, '自动同步')}</div>
      <p>${ui.error ? esc(ui.error) : state.synced ? '上次同步于 ' + dateString(state.synced) + ' ' + timeString(state.synced) : '尚未同步'}</p>
      <p>专注方案、记录和通用偏好会在设备间合并。运行中的计时和自定义音频仅留在本机。</p>
      <div class="actions"><button data-a="disconnect" class="ghost" ${ui.syncing ? 'disabled' : ''}>断开连接</button>
      <button data-a="sync-now" class="primary" ${ui.syncing ? 'disabled' : ''}>${icon('RefreshCw', 17)}${ui.syncing ? '同步中' : '立即同步'}</button></div>`, 'account')
    return
  }
  modal('账号与同步', `<p>在其他设备上连接同一个网盘账号，即可合并专注方案、历史和偏好。计时本身只在本机运行。</p>
    <form id="connect">
      <label class="field">网盘服务<select name="service"><option value="nut">坚果云</option><option value="other">Nextcloud 或其他 WebDAV</option></select></label>
      <label class="field">WebDAV 目录<input name="url" required type="url" autocomplete="off" value="https://dav.jianguoyun.com/dav/" readonly></label>
      <label class="field">账号<input name="user" required autocomplete="off" autocapitalize="none" placeholder="网盘登录名或邮箱"></label>
      <label class="field">应用密码<input type="password" name="password" autocomplete="off" required placeholder="在网盘中单独生成"></label>
      <p>坚果云网页版 → 账户信息 → 安全选项 → 添加应用。请使用单独的应用密码。</p>
      <p>连接后，本机记录（含任务名）会以 JSON 存入该目录的 Countdown-v3 文件夹。凭据由本机系统保护。请勿使用公共共享目录。</p>
      <button type="submit" class="primary wide" ${ui.syncing || platform === 'web' ? 'disabled' : ''}>${icon('CloudSync', 18)}${platform === 'web' ? '请在安装版中连接' : ui.syncing ? '连接中' : '连接并合并数据'}</button>
    </form>`, 'account')
}
async function synchronize(interactive: boolean, login?: Login) {
  if (ui.syncing || (!ui.account && !login)) return
  ui.syncing = true
  const button = $<HTMLButtonElement>('#connect button[type=submit]')
  if (button) { button.disabled = true; button.textContent = '连接中…' }
  if (ui.account && dialog.open && dialog.dataset.name === 'account') accountDialog()
  $('#header').innerHTML = header(state, ui)
  try {
    const before = JSON.stringify(state.library)
    const library = await reconcile(state.device, () => state.library, args => call('dav', args), login)
    if (login) {
      await call('login', login)
      ui.account = { user: login.user, url: login.url }
    }
    state.library = merge(state.library, library)
    state.synced = Date.now()
    ui.error = ''
    await save(false)
    if (interactive) toast('已与网盘同步')
    if (before !== JSON.stringify(state.library)) { render(); background() }
  } catch (e) {
    ui.error = message(e)
    if (interactive) report(e)
  } finally {
    ui.syncing = false
    if (button) { button.disabled = false; button.textContent = '连接并合并数据' }
    $('#header').innerHTML = header(state, ui)
    if (ui.account && dialog.open && dialog.dataset.name === 'account') accountDialog()
  }
}

function showSound() {
  modal('提示音', `<label class="field">提醒声音<select id="sound-list">${
    options([['1', '提示音 1'], ['2', '提示音 2'], ['3', '提示音 3'], ['4', '提示音 4'],
      ...(state.custom ? [['custom', state.custom]] : [])], selectSound())}</select></label>
    <div class="actions"><button class="ghost" data-a="audio">${icon('FileMusic', 16)}导入音频</button>
      <button class="primary" data-a="preview">${icon('Play', 14)}试听</button></div>
    <p>支持 MP3、WAV 和设备可解码的 OGG，最大 8 MB。自定义音频保存在本机。试听使用设定的音量。</p>`, 'sound')
}

function intervals() {
  const mode = $<HTMLSelectElement>('#plan [name=mode]').value
  $('#intervals').hidden = mode === 'none'
  for (const el of document.querySelectorAll<HTMLInputElement>('#intervals input')) {
    el.disabled = mode === 'none' || (el.name === 'max' && mode === 'fixed')
    el.closest('label')!.hidden = el.disabled
  }
}
function planFromForm(data: FormData): Plan {
  const seconds = (key: string) => Math.round(Number(data.get(key)) * 60)
  const mode = data.get('mode') as Plan['mode']
  return { name: String(data.get('name')).trim(), mode,
    total: seconds('minutes') + Number(data.get('seconds')),
    min: mode === 'none' ? 180 : seconds('min'),
    max: mode === 'none' ? 300 : seconds(mode === 'fixed' ? 'min' : 'max'),
    rest: mode === 'none' ? 10 : Number(data.get('rest')), finish: seconds('finish') }
}
async function submit(form: HTMLFormElement) {
  const data = new FormData(form)
  if (form.id === 'plan') {
    const plan = planFromForm(data)
    const error = issue(plan)
    if (error) throw new Error(error)
    const id = form.dataset.val || uuid()
    write(state, 'p:' + id, plan)
    set(state, 'selected', id)
    toast(state.session ? '已保存，下次专注时生效' : '已应用方案')
  } else if (form.id === 'task') {
    state.draft = String(data.get('name')).trim().slice(0, 80)
  } else if (form.id === 'goal') {
    set(state, 'goal', Number(data.get('goal')))
  } else if (form.id === 'connect') {
    return synchronize(true, normalize({ url: String(data.get('url')), user: String(data.get('user')),
      password: String(data.get('password')) }))
  }
  close()
  render()
  void save(form.id !== 'task')
}

async function action(a: string, v = '') {
  const run = state.session
  switch (a) {
    case 'nav':
      ui.page = v as Page
      ui.immersive = false
      fullscreen()
      render(true)
      return
    case 'close': close(); return
    case 'theme': set(state, 'theme', document.documentElement.dataset.dark === 'yes' ? 'light' : 'dark'); break
    case 'scene': set(state, 'scene', !prefs().scene); break
    case 'mute':
      set(state, 'muted', !prefs().muted)
      if (prefs().muted) sound.pause()
      toast(prefs().muted ? '提示音已关闭' : '提示音已开启')
      background()
      break
    case 'plans': modal('专注方案', choosePlan(state)); return
    case 'pick':
      set(state, 'selected', v)
      close()
      toast(run ? '下一次使用此方案' : '已选择 ' + current().name)
      break
    case 'new-plan': case 'edit': {
      const id = a === 'new-plan' ? '' : v || planId(state)
      const plan = id ? plans(state)[id] : { ...current(), name: '' }
      modal(id ? '调整方案' : '新建方案', editPlan(id, plan))
      intervals()
      return
    }
    case 'delete-plan':
      confirmAction(presets[v] ? '恢复默认方案？' : '删除此方案？', '已完成的记录将保留。', 'remove-plan', presets[v] ? '恢复' : '删除', v)
      return
    case 'remove-plan':
      write(state, 'p:' + v, presets[v] || null)
      if (!presets[v] && prefs().selected === v) set(state, 'selected', 'classic')
      modal('专注方案', choosePlan(state))
      break
    case 'task':
      modal('这次想专注什么？', `<form id="task">
        <label class="field">任务名称<input name="name" autofocus maxlength="80" placeholder="例如，阅读第三章" value="${esc(state.draft)}"></label>
        <button class="wide primary" type="submit">保存</button></form>`)
      return
    case 'goal':
      modal('每日专注目标', `<form id="goal"><label class="field">目标时长（分钟）<input autofocus type="number" min="1" max="1440" required name="goal" value="${prefs().goal}"></label>
        <button class="primary wide" type="submit">保存</button></form>`)
      return
    case 'toggle': case 'repeat':
      if (!run || snap()?.phase === 'done') start()
      else {
        state.session = pause(run, Date.now())
        if (state.session.paused) sound.pause()
        render()
        void save(false)
        background()
      }
      return
    case 'reset': reset(); return
    case 'stop':
      if (!run) return
      if (snap()?.completed) { reset(); return }
      if (!run.paused) {
        resumeOnCancel = true
        state.session = pause(run, Date.now())
        sound.pause()
        render()
        background()
        void save(false)
      }
      modal('提前结束专注？', `<p>已经专注 ${duration(Math.floor(snap()!.focus / 1000))}。提前结束的时长会计入今日专注，不计入完成次数。</p>
        <div class="actions"><button class="text-btn danger" data-a="discard">放弃记录</button>
          <button class="ghost" data-a="close">返回</button>
          <button class="primary" data-a="end">结束并保存</button></div>`)
      return
    case 'end': case 'discard':
      resumeOnCancel = false
      if (run && a === 'end') {
        const item = entry(run, Date.now())
        if (item.focus > 0) write(state, 'h:' + run.id, item)
      }
      reset()
      return
    case 'dismiss':
      dismissed = previousPhase
      sound.pause()
      hideCurtain()
      ui.page = 'timer'
      render()
      return
    case 'skip':
      if (run) {
        state.session = skip(run, Date.now())
        sound.pause()
        hideCurtain()
        update(Date.now(), true)
        background()
        void save(false)
      }
      return
    case 'immersive':
      if (ui.mini) await action('mini')
      ui.immersive = !ui.immersive
      fullscreen()
      render()
      return
    case 'mini':
      if (!desktop || !shade.hidden || dialog.open) return
      ui.immersive = false
      fullscreen()
      ui.mini = !ui.mini
      render()
      await call('mini', { active: ui.mini })
      return
    case 'tray': await call('tray'); return
    case 'sound': showSound(); return
    case 'preview': await play(true); return
    case 'audio': {
      const name = await call('pickSound')
      if (!name) return
      state.custom = name.slice(0, 255).replace(/[\u0000-\u001f\u007f]/g, '')
      state.useCustom = true
      showSound()
      void save(false)
      background()
      render()
      return
    }
    case 'days': ui.days = Number(v); render(); return
    case 'bar': toast(v); return
    case 'more': ui.limit += 25; render(); return
    case 'delete-entry': confirmAction('删除这条记录？', '删除也会同步到其他已连接的设备。', 'remove-entry', '删除', v); return
    case 'remove-entry': write(state, 'h:' + v, null); close(); break
    case 'sync': accountDialog(); return
    case 'sync-now': await synchronize(true); return
    case 'auto':
      state.autoSync = !state.autoSync
      clearTimeout(syncTimeout)
      await save(false)
      accountDialog()
      if (state.autoSync) void synchronize(true)
      return
    case 'disconnect':
      modal('断开网盘连接？', `<p>将移除本机凭据，网盘中的数据不会删除。保留本机副本时，连接另一个账号会把这些数据合并到新账号。</p>
        <div class="actions"><button class="ghost" data-a="logout" data-val="keep">保留本机副本</button>
          <button class="primary" data-a="logout" data-val="clear" ${run ? 'disabled' : ''}>清除本机记录</button></div>
        ${run ? '<p>请先返回并结束计时，再清除本机记录。</p>' : ''}`)
      return
    case 'logout':
      if (ui.syncing) throw new Error('请等待本次同步结束')
      await call('logout')
      if (v === 'clear' && !run) { state.library = empty(); state.draft = '' }
      state.device = uuid()
      state.synced = 0
      ui.account = null; ui.error = ''
      close()
      await save(false)
      render()
      return
    case 'export':
      if (await call('export', { data: JSON.stringify(state.library) })) toast('已导出备份')
      return
    case 'import': {
      const raw = await call('import')
      if (!raw) return
      try { backup = validate(JSON.parse(raw)) }
      catch { throw new Error('文件无效，请选择 Countdown 3 导出的 JSON 备份') }
      const count = history({ ...state, library: backup }).length
      confirmAction('合并备份？', `此备份包含 ${count} 条专注记录。相同记录保留最近一次修改，已删除的记录不会因旧备份而恢复。${ui.account ? '更改会同步到已连接的网盘。' : ''}`, 'merge', '合并')
      return
    }
    case 'merge':
      if (backup) state.library = validate(merge(state.library, backup))
      backup = undefined
      toast('备份已合并')
      close()
      background()
      break
    case 'about':
      modal('关于 Countdown', `<div class="account"><img width="62" alt="" src="assets/clock.svg">
        <strong>Countdown 3.0.0</strong><small>silentcaty · Windows / macOS / Android</small></div>
        <p>专注中穿插短休息，结束后可以再休息一会。统计按记录结束时的本地日期汇总，暂停与休息不计入专注时间。</p>
        ${desktop ? '<p>空格开始或暂停，M 切换置顶迷你钟，F 切换沉浸模式，Esc 退出弹窗或跳过休息。计时中关闭窗口会收至后台。</p>' : ''}
        <p>默认仅保存在本机。启用同步后，数据由你选择的网盘服务存储。</p>
        <p>字体 Manrope · 图标 Lucide · 海岸插画 ImageGen</p>
        <button class="ghost wide" data-a="licenses">开源许可</button>`)
      return
    case 'licenses':
      modal('开源许可', `<pre class="legal">${esc(LEGAL)}</pre>`)
      return
    case 'refresh-service': background(); return
    case 'tick': update(); return
    case 'back':
      if (dialog.open) close()
      else if (!shade.hidden) await action('dismiss')
      else if (ui.immersive) await action('immersive')
      else if (ui.page !== 'timer') await action('nav', 'timer')
      else await call('tray')
      return
    default: return
  }
  render()
  void save()
}

declare const LEGAL: string
function change(el: HTMLInputElement | HTMLSelectElement) {
  if (el.name === 'mode') return intervals()
  if (el.name === 'service') {
    const url = $<HTMLInputElement>('#connect [name=url]')
    url.readOnly = el.value === 'nut'
    url.value = url.readOnly ? 'https://dav.jianguoyun.com/dav/' : ''
    url.placeholder = 'https://cloud.example.com/remote.php/dav/files/用户名/'
    return
  }
  if (el.id === 'sound-list') {
    sound.pause()
    state.useCustom = el.value === 'custom'
    if (!state.useCustom) set(state, 'sound', el.value as '1' | '2' | '3' | '4')
  } else if (el.id === 'volume') set(state, 'volume', Number(el.value))
  else if (el.dataset.setting === 'theme') set(state, 'theme', el.value as 'light' | 'dark' | 'system')
  else if (el.dataset.setting === 'alerts') set(state, 'alerts', el.value as 'screen' | 'window' | 'quiet')
  else return
  background()
  void save()
  render()
}
function listen() {
  window.command = a => { void action(a).catch(report) }
  document.addEventListener('click', event => {
    const target = event.target as HTMLElement
    const button = target.closest<HTMLButtonElement>('[data-a]')
    if (button && !button.disabled) void action(button.dataset.a!, button.dataset.val || '').catch(report)
    if (target === dialog) {
      const r = dialog.getBoundingClientRect()
      if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) close()
    }
  })
  dialog.addEventListener('cancel', event => { event.preventDefault(); close() })
  document.addEventListener('submit', event => {
    event.preventDefault()
    void submit(event.target as HTMLFormElement).catch(report)
  })
  document.addEventListener('input', event => {
    const el = event.target as HTMLInputElement
    if (el.id === 'volume') $('#level').textContent = el.value + '%'
  })
  document.addEventListener('change', event => {
    try { change(event.target as HTMLInputElement) } catch (e) { report(e) }
  })
  window.addEventListener('keydown', e => {
    if (dialog.open || e.repeat || e.altKey || e.ctrlKey || e.metaKey) return
    if (e.key === 'Escape') {
      if (!shade.hidden) window.command('skip')
      else if (ui.mini) window.command('mini')
      else if (ui.immersive) window.command('immersive')
      else if (ui.page !== 'timer') void action('nav', 'timer')
    }
    if (ui.page !== 'timer' || !shade.hidden || (e.target as Element)?.matches?.('input,select,textarea')) return
    if (e.code === 'Space' && !(e.target as Element)?.matches?.('button:focus-visible')) {
      e.preventDefault()
      window.command('toggle')
    }
    if (e.key.toLowerCase() === 'f') window.command('immersive')
    if (e.key.toLowerCase() === 'm' && desktop) window.command('mini')
  })
  media.addEventListener('change', () => render())
  const resume = () => {
    update()
    if (state.autoSync && Date.now() - state.synced > 60000) void synchronize(false)
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) resume() })
  window.addEventListener('online', resume)
  window.setInterval(() => { if (state.autoSync && !document.hidden) void synchronize(false) }, 300000)
  window.setInterval(() => { if (state.session || previousDay !== new Date().toDateString()) update() }, 300)
}
async function boot() {
  const raw = await call('read')
  state = raw ? readState(raw) : fresh()
  if (!raw && platform === 'windows') {
    state.custom = await call('legacy').catch(() => '')
    if (state.custom) { state.useCustom = true; toast('已从旧版本导入自定义提示音') }
  }
  if (!raw) await save(false)
  ui.account = await call('account').catch(() => {
    toast('暂时无法读取网盘凭据，请解锁系统凭据或重新连接')
    return null
  })
  listen()
  render()
  update(Date.now(), true)
  background()
  document.body.dataset.ready = 'true'
  void call('ready').catch(report)
  if (state.autoSync) void synchronize(false)
}
void boot().catch(e => {
  main.innerHTML = `<article class="page sheet"><h1>无法打开本机数据</h1>
    <p>${esc(message(e))}</p><p>为保护原有记录，未覆盖数据。请先备份应用数据目录，再重新启动。</p></article>`
})
