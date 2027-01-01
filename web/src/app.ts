import { call, platform } from './bridge.ts'
import { empty, fresh, getPreferences, history, merge, plans, readState, set, uuid, validate, write,
  type State, type Library } from './data.ts'
import { begin, clock, duration, entry, inspect, issue, pause, presets, schedule, skip,
  type Plan, type Snapshot } from './timer.ts'
import { Live, Expired, attach, checkPassword, clockNow, credential, normalizeService, normalizeUser, request, secret,
  type LoginResult, type Packet, type Device, type Event as SyncEvent } from './cloud.ts'
import { localDialog, localURL, privateService, pairing, peer, type Peer } from './local.ts'
import { cueFile, isCue } from './sounds.ts'
import { authForm, devicesPanel, headings, hostName, profilePanel, rescuePanel, soundsPanel, type Mode } from './panels.ts'
import { btn, esc, icon } from './icons.ts'
import { choosePlan, curtain, desktop, editPlan, header, planId,
  records, settings, timer, timeString, type UI, type Page } from './views.ts'

const $ = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!
const main = $('#main'), dialog = $<HTMLDialogElement>('#dialog'), shade = $('#curtain')
const media = matchMedia('(prefers-color-scheme: dark)')
const ui: UI = { page: 'timer', syncing: false, connecting:false, account: null, error: '', immersive: false, mini: false, days: 7, limit: 25 }
let state: State
let previousPhase = '', previousDay = '', full = false, dismissed = ''
let suspendedDialog = false, resumeOnCancel = false
let backup: Library | undefined
let toastTimeout = 0, playSequence = 0
let live: Live | undefined
let authenticating = false
let selectedPeer: Peer | undefined
let queue: Promise<unknown> = Promise.resolve()
const sound = new Audio()
const message = (e: unknown) => e instanceof Error ? e.message : '操作失败，请重试'
const prefs = () => getPreferences(state)
const current = () => plans(state)[planId(state)]
const snap = () => state.session ? inspect(state.session, clockNow(state)) : null
function toast(text: string, source = 'app') {
  const el = $('#toast')
  el.dataset.source = source
  el.textContent = text
  el.hidden = false
  clearTimeout(toastTimeout)
  toastTimeout = window.setTimeout(() => el.hidden = true, 3500)
}
function report(e: unknown) {
  if (dialog.open) {
    $('#error').textContent = message(e)
    $('#error').hidden = false
    $('#error').scrollIntoView({block:'nearest'})
  } else toast(message(e))
}
function save(sync = true) {
  const data = JSON.stringify(state)
  queue = queue.then(() => call('store', { data })).catch(() =>
    toast('无法写入本机存储，请立即导出备份并检查磁盘空间'))
  if (sync) live?.kick()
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
      const owner = state.autoSync && !state.cloud?.pending ? state.cloud?.owner : ''
      const hint = ui.connecting ? '正在核对其他设备的进度…' :
        ui.error && state.autoSync && ui.account ? '网络中断 · 暂用本机进度' : view.phase === 'done' ? '实际专注 ' + duration(Math.floor(view.focus / 1000)) :
        run.paused ? owner && ['Windows','Android','macOS'].includes(owner) ?
          '由 ' + owner + ' 暂停' : '已专注 ' + clock(view.focus) :
          view.phase === 'finish' ? '本轮专注已完成' :
            view.phase === 'break' ? '总计时剩余 ' + clock(view.left) :
              view.next ? clock(view.nextIn) + ' 后小憩' : '预计 ' + timeString(clockNow(state) + view.left) + ' 结束'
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
  dialog.innerHTML = `<div class="dialog-head"><h2 id="dialog-title">${esc(title)}</h2>${name === 'rescue' ? '' : btn('close', '关闭', 'X')}</div>
    <div class="dialog-body">${body}<p class="error" id="error" role="alert" hidden></p></div>`
  dialog.dataset.name = name
  if (!dialog.open && !suspendedDialog) dialog.showModal()
  dialog.scrollTop = 0
  $('#dialog .dialog-body').scrollTop = 0
  $('#dialog input[autofocus]')?.focus()
}
function close(force = false) {
  if (!force && (authenticating || dialog.dataset.name === 'rescue')) return
  if (selectedPeer) void cancelPeer().catch(report)
  if (dialog.open) dialog.close()
  suspendedDialog = false
  dialog.innerHTML = ''
  dialog.dataset.name = ''
  if (sound.dataset.preview === 'yes') stopAudio()
  if (resumeOnCancel) {
    resumeOnCancel = false
    if (state.session?.paused) {
      state.session = pause(state.session, clockNow(state))
      changedClock()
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
function refreshPreview() {
  for (const b of document.querySelectorAll<HTMLButtonElement>('#dialog [data-a="preview"]')) {
    const active = !sound.paused && sound.dataset.preview === 'yes' && sound.dataset.key === b.dataset.val
    b.setAttribute('aria-pressed',String(active))
    b.innerHTML = icon(active ? 'Square' : 'Play',15)
  }
}
function stopAudio() {
  playSequence++
  sound.pause()
  refreshPreview()
}
sound.onended = refreshPreview
async function play(preview = false, key = selectSound()) {
  const p = prefs()
  if (!preview && (p.muted || !p.volume || p.alerts === 'quiet' || platform === 'android')) return
  if (preview && !sound.paused && sound.dataset.preview === 'yes' && sound.dataset.key === key) {
    stopAudio()
    return
  }
  stopAudio()
  if (preview && !p.volume) throw Error('音量为零，请先在设置中调高音量')
  if (!isCue(key) && key !== 'custom') return
  const sequence = playSequence
  sound.dataset.preview = preview ? 'yes' : 'no'
  sound.dataset.key = key
  sound.volume = p.volume / 100
  try {
    const path = key === 'custom' ? await call('audio') : cueFile(key)
    if (sequence !== playSequence) return
    sound.src = path
    await sound.play()
    refreshPreview()
  } catch {
    if (sequence === playSequence) report(Error('此音频无法播放，请换一段声音'))
  }
}
function changedClock() {
  if ($('#toast').dataset.source === 'clock') $('#toast').hidden = true
  live?.markClock()
  void save(false)
  background()
}
function background() {
  if (platform === 'web') return
  const run = state.session, view = snap(), p = prefs()
  void call('timer', { phase: view?.phase ?? 'idle', paused: !!run?.paused,
    id: run?.id || '', remaining: clock(view?.remaining || 0), connected:!!ui.account && state.autoSync,
    title: run?.task || run?.plan.name || 'Countdown', sound: selectSound(),
    volume: p.muted || p.alerts === 'quiet' ? 0 : p.volume, quiet: p.alerts === 'quiet',
    events: run ? schedule(run, clockNow(state)).map(e => ({...e, at:e.at-(state.cloud?.offset || 0)})) : [] }).catch(report)
}
function update(now = clockNow(state), silent = false) {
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
  state.session = begin(plan, task, clockNow(state), uuid())
  previousPhase = ''; dismissed = ''
  ui.page = 'timer'
  update()
  changedClock()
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
  changedClock()
}
async function chooseLocal(form: HTMLFormElement, data: FormData) {
  if (authenticating || ui.account) return
  const ip=String(data.get('ip')||'')
  const url=privateService(ip)
  const button=form.querySelector<HTMLButtonElement>('[type=submit]')!
  const label=button.textContent
  authenticating=true
  button.disabled=true
  button.textContent='正在连接…'
  $('#error').hidden=true
  try {
    if (form.id==='host-lan') {
      const host=await call('lan',{op:'start',ip})
      selectedPeer=peer(host,localURL,ip)
      accountDialog(host.registered ? 'login' : 'register')
    } else {
      const info=await call('lan',{op:'probe',url})
      selectedPeer=peer(info,url)
      modal('核对设备指纹',await pairing(selectedPeer,true),'pair')
    }
  } finally {
    authenticating=false
    button.disabled=false
    button.textContent=label
  }
}
async function cancelPeer() {
  const host=selectedPeer?.host
  selectedPeer=undefined
  if (host && !ui.account) await call('lan',{op:'stop'})
}
async function resumeAccount() {
  const a=ui.account
  if (a?.host) {
    try {
      const info=await call('lan',{op:'start',ip:a.host})
      if (ui.account!==a) return
      if (info.cert!==a.cert) {
        await call('lan',{op:'stop'})
        throw Error('本机证书已更新，请退出登录并重新配对')
      }
    } catch(e) {
      if (ui.account===a) {
        ui.connecting=false
        ui.error=message(e)
        refreshAccount()
      }
      return
    }
  }
  if (a===ui.account) connectLive()
}
function accountDialog(mode: Mode = 'login') {
  if (ui.account && mode !== 'delete' && mode !== 'password') {
    modal('账号与同步',profilePanel(state,ui),'account')
    return
  }
  const prev = $<HTMLFormElement>('#connect')
  const user = ui.account?.user || prev?.querySelector<HTMLInputElement>('[name=user]')?.value
  const url = prev?.querySelector<HTMLInputElement>('[name=url]')?.value
  modal(selectedPeer && mode!=='recover' ? '局域网同步' : headings[mode],authForm(mode,user,url,selectedPeer),'auth')
}
function refreshAccount() {
  $('#header').innerHTML = header(state,ui)
  if (dialog.open && dialog.dataset.name === 'account') {
    const scroll = $('.dialog-body').scrollTop
    accountDialog()
    $('.dialog-body').scrollTop = scroll
  }
}
async function rpc<T>(payload: Record<string,unknown>) {
  const account = ui.account
  if (!account) throw Error('请先登录')
  const answer = await request<T>(p => call('cloud',{...p,device:account.device}),account.url,payload)
  if (account !== ui.account) throw Error('登录状态已改变')
  return answer
}
async function forget(keep = false) {
  live?.stop()
  live = undefined
  ui.account = null
  ui.error = ''
  ui.syncing = ui.connecting = false
  backup = undefined
  resumeOnCancel = false
  close(true)
  if (!keep) {
    stopAudio()
    state.session = null
    state.draft = ''
    state.library = empty()
    previousPhase = dismissed = ''
    ui.immersive = false
    hideCurtain()
  } else if (state.session && state.cloud) {
    const d = state.cloud.offset
    state.session = {...state.session, started:state.session.started-d, anchor:state.session.anchor-d}
  }
  state.device = uuid()
  state.synced = 0
  state.autoSync = true
  delete state.cloud
  render()
  background()
  await Promise.all([save(false), call('logout')])
}
function received(e: SyncEvent) {
  const hadError = !!ui.error || ui.connecting
  ui.connecting = false
  ui.error = ''
  if (e.timer) {
    stopAudio()
    resumeOnCancel = false
    if (dialog.dataset.name === 'stop') close(true)
    hideCurtain()
    previousPhase = dismissed = ''
    if (!state.session) {
      state.draft = ''
      ui.immersive = false
      fullscreen()
    }
  }
  if (e.changed || hadError) {
    render()
    if (e.timer) update(clockNow(state),true)
    background()
  }
  if (e.saved || e.changed) void save(false)
  if (e.conflict) toast('另一台设备已更新计时，已采用最新状态')
  else if (e.timer && e.owner) {
    const status = !state.session ? '结束了计时' : state.session.paused ? '已暂停计时' :
      snap()?.phase === 'done' ? '已完成计时' : '正在计时'
    toast(e.owner + ' ' + status, 'clock')
  }
  if (!ui.syncing && (hadError || e.changed || e.saved)) refreshAccount()
}
function connectLive() {
  live?.stop()
  if (!ui.account?.uid) return
  attach(state,ui.account.uid)
  ui.connecting = state.autoSync
  live = new Live(state,{
    send: body => rpc<Packet>(body),
    visible: () => desktop || !document.hidden || !!state.session && snap()?.phase !== 'done',
    received,
    failed(error) {
      if (error instanceof Expired) {
        void forget().then(() => toast(error.message)).catch(report)
        return
      }
      if (ui.error === error.message && !ui.connecting) return
      ui.connecting = false
      ui.error = error.message
      if (ui.page === 'settings') render()
      refreshAccount()
    }
  })
  live.kick(true)
}
async function synchronize() {
  if (ui.account?.host && (!live || ui.error)) await resumeAccount()
  if (!live || ui.syncing) return
  ui.syncing = true
  refreshAccount()
  try {
    if (await live.sync()) toast('计时和数据已同步')
  } finally {
    ui.syncing = false
    refreshAccount()
  }
}
async function authorize(form: HTMLFormElement,data: FormData) {
  if (authenticating) return
  const value = (name: string) => String(data.get(name) || '')
  const mode = form.dataset.mode as Mode
  const user = ui.account?.user || normalizeUser(value('user'))
  const password = value('password')
  if (mode === 'register' || mode === 'recover') checkPassword(password,value('confirm'))
  if (mode === 'password') checkPassword(value('next'),value('confirm'))
  const submit = form.querySelector<HTMLButtonElement>('[type=submit]')!
  const label = submit.textContent
  const fields = [...dialog.querySelectorAll<HTMLInputElement|HTMLButtonElement>('button,input')]
  const disabled = fields.map(el=>el.disabled)
  fields.forEach(el=>el.disabled=true)
  submit.textContent = '正在处理…'
  $('#error').hidden = true
  authenticating = true
  try {
    const local = !!(selectedPeer?.cert || ui.account?.cert)
    const url = ui.account?.url || selectedPeer?.url || normalizeService(value('url'))
    const proof = await secret(user,password,local,url)
    let rescue = ''
    if (mode === 'delete') {
      await rpc({op:'delete',secret:proof})
      await forget()
      toast('账号与云端数据已删除')
      return
    } else if (mode === 'password') {
      const next = await secret(user,value('next'),local,url)
      rescue = (await rpc<{rescue:string}>({op:'password',secret:proof,next})).rescue
    } else {
      const pin = selectedPeer ? {cert:selectedPeer.cert,host:selectedPeer.host} : {}
      const result = await request<LoginResult>(p => call('cloud',{...p,...pin}),url,{
        op:mode, user, secret:proof, title:hostName, ...(mode === 'recover' ? {code:value('code')} : {})
      })
      const login = {...credential(result,user,url),...pin}
      if (state.cloud && state.cloud.uid !== login.uid)
        throw Error('本机仍有其他账号的数据，请先重新登录原账号并退出')
      await call('login',login)
      ui.account = {uid:login.uid,user,url,device:login.device,...pin}
      selectedPeer=undefined
      ui.error = ''
      connectLive()
      void save(false)
      render()
      rescue = result.rescue || ''
    }
    if (rescue && /^[a-f0-9]{32}$/.test(rescue)) modal('账号恢复',rescuePanel(rescue),'rescue')
    else { close(true); toast('已登录 ' + user) }
  } finally {
    authenticating = false
    fields.forEach((el,i)=>el.disabled=disabled[i])
    submit.textContent = label
  }
}
async function showDevices() {
  const account = ui.account
  const {devices,device} = await rpc<{devices: Device[]; device: string}>({op:'devices'})
  if (account === ui.account && dialog.open && ['account','revoke'].includes(dialog.dataset.name!))
    modal('登录设备', devicesPanel(devices,device),'devices')
}

function showSound() {
  const pos = dialog.dataset.name === 'sound' ? $('.dialog-body').scrollTop : 0
  modal('提示音', soundsPanel(state),'sound')
  $('.dialog-body').scrollTop = pos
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
  } else if (form.id === 'host-lan' || form.id === 'join-lan') {
    return chooseLocal(form,data)
  } else if (form.id === 'connect') {
    return authorize(form,data)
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
        state.session = pause(run, clockNow(state))
        if (state.session.paused) {
          sound.pause()
          if (!shade.hidden) hideCurtain()
        } else if (snap()?.phase === 'break' || snap()?.phase === 'finish') {
          previousPhase = ''
          update(clockNow(state),true)
        }
        render()
        changedClock()
      }
      return
    case 'reset': reset(); return
    case 'stop':
      if (!run) return
      if (snap()?.completed) { reset(); return }
      if (!run.paused) {
        resumeOnCancel = true
        state.session = pause(run, clockNow(state))
        sound.pause()
        render()
        changedClock()
      }
      modal('提前结束专注？', `<p>已经专注 ${duration(Math.floor(snap()!.focus / 1000))}。提前结束的时长会计入今日专注，不计入完成次数。</p>
        <div class="actions"><button class="text-btn danger" data-a="discard">放弃记录</button>
          <button class="ghost" data-a="close">返回</button>
          <button class="primary" data-a="end">结束并保存</button></div>`, 'stop')
      return
    case 'end': case 'discard':
      resumeOnCancel = false
      if (run && a === 'end') {
        const item = entry(run, clockNow(state))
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
        state.session = skip(run, clockNow(state))
        sound.pause()
        hideCurtain()
        update(clockNow(state), true)
        changedClock()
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
    case 'preview':
      $('#error').hidden = true
      await play(true,v || selectSound())
      return
    case 'choose-sound':
      if (v !== 'custom' && !isCue(v)) return
      stopAudio()
      state.useCustom = v === 'custom'
      if (isCue(v)) set(state,'sound',v)
      showSound()
      background()
      break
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
    case 'lan':
      if (authenticating || ui.account) return
      await cancelPeer()
      {
        const view=await localDialog()
        if (dialog.open && !ui.account) modal('局域网同步',view,'local')
      }
      return
    case 'trust-peer': if (selectedPeer) accountDialog(); return
    case 'internet':
      if (authenticating) return
      await cancelPeer()
      accountDialog()
      return
    case 'pair-info':
      if (ui.account?.cert) {
        const a=ui.account
        const panel=await pairing(a,false)
        if (dialog.open && ui.account===a) modal('配对信息',panel,'pair-info')
      }
      return
    case 'auth': accountDialog(v as Mode); return
    case 'saved-code': close(true); return
    case 'devices': await showDevices(); return
    case 'revoke-check':
      confirmAction('移除此设备？','设备下次连接时会退出账号。其他设备上的计时不受影响。','revoke','移除',v)
      dialog.dataset.name = 'revoke'
      return
    case 'revoke':
      await rpc({op:'revoke', device:v})
      await showDevices()
      return
    case 'sync-now': await synchronize(); return
    case 'auto':
      state.autoSync = !state.autoSync
      if (!state.autoSync) { live?.offline(); ui.connecting = false; ui.error = '' }
      background()
      await save(false)
      render()
      accountDialog()
      if (state.autoSync) void synchronize()
      return
    case 'disconnect':
      modal('退出登录？', `<p>${ui.account?.host ? '退出后局域网服务将关闭，主机上的账号与记录会保留。' : '其他设备的计时不会停止，账号中的记录也会保留。'}默认清除本机的账号副本。</p>
        ${state.cloud?.pending || state.cloud?.dirty.length ? '<p class="warn">还有未同步的更改，建议先手动同步或保留本机副本。</p>' : ''}
        <p>如果保留副本，下次登录时会将本机数据合并到登录的账号。</p>
        <div class="actions"><button class="ghost" data-a="logout" data-val="keep">保留副本并退出</button>
          <button class="primary" data-a="logout" data-val="clear">清除本机数据并退出</button></div>`,'disconnect')
      return
    case 'logout': {
      if (authenticating || !ui.account) return
      authenticating = true
      live?.stop()
      try {
        const revoked = await rpc({op:'logout'}).then(()=>true,()=>false)
        await forget(v === 'keep')
        toast(revoked ? '已退出登录' : '已从本机退出，可从其他设备移除此登录')
      } finally { authenticating = false }
      return
    }
    case 'export':
      if (await call('export', { data: JSON.stringify(state.library) })) toast('已导出备份')
      return
    case 'import': {
      const raw = await call('import')
      if (!raw) return
      try { backup = validate(JSON.parse(raw)) }
      catch { throw new Error('文件无效，请选择 Countdown 3 导出的 JSON 备份') }
      const count = history({ ...state, library: backup }).length
      confirmAction('合并备份？', `此备份包含 ${count} 条专注记录。相同记录保留最近一次修改，已删除的记录不会因旧备份而恢复。${ui.account ? '更改会同步到此账号的其他设备。' : ''}`, 'merge', '合并')
      return
    }
    case 'merge':
      if (backup) {
        state.library = validate(merge(state.library, backup))
        if (state.cloud) state.cloud.dirty = Object.keys(state.library.records)
      }
      backup = undefined
      toast('备份已合并')
      close()
      background()
      break
    case 'about':
      modal('关于 Countdown', `<div class="account"><img width="62" alt="" src="assets/clock.svg">
        <strong>Countdown 3.1.0</strong><small>silentcaty · Windows / macOS / Android</small></div>
        <p>专注中穿插短休息，结束后可以再休息一会。统计按记录结束时的本地日期汇总，暂停与休息不计入专注时间。</p>
        ${desktop ? '<p>空格开始或暂停，M 切换置顶迷你钟，F 切换沉浸模式，Esc 退出弹窗或跳过休息。计时中关闭窗口会收至后台。</p>' : ''}
        <p>未登录时数据仅保存在本机。登录后，同一账号的设备共享方案、记录、通用偏好和计时。退出或离线时无法实时互控。</p>
        <p>字体 Manrope · 图标 Lucide · 音效 Kenney · 海岸插画 ImageGen</p>
        <button class="ghost wide" data-a="licenses">开源许可</button>`)
      return
    case 'licenses':
      modal('开源许可', `<pre class="legal">${esc(LEGAL)}</pre>`)
      return
    case 'refresh-service': background(); return
    case 'tick': update(); return
    case 'resume-app':
      update()
      if (state.session && snap()?.phase !== 'done') background()
      live?.kick(true)
      return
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
  if (el.id === 'volume') set(state, 'volume', Number(el.value))
  else if (el.dataset.setting === 'theme') set(state, 'theme', el.value as 'light' | 'dark' | 'system')
  else if (el.dataset.setting === 'alerts') set(state, 'alerts', el.value as 'screen' | 'window' | 'quiet')
  else return
  background()
  void save()
  render()
}
function listen() {
  window.command = a => { void action(a).catch(report) }
  window.controlFromAlert = (id,paused) => {
    if (platform !== 'android' || state.session?.id !== id || state.session.paused === paused || snap()?.phase === 'done') return
    if (dialog.dataset.name === 'stop') { resumeOnCancel = false; close(true) }
    window.command('toggle')
  }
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
    live?.kick(true)
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) resume() })
  window.addEventListener('offline', () => {
    if (ui.account && state.autoSync && !ui.account.cert) {
      live?.offline()
      ui.error = '网络已断开，更改暂存本机，联网后会自动重试'
      ui.connecting = false
      render()
      refreshAccount()
    }
  })
  window.addEventListener('online', resume)
  window.setInterval(() => {
    if (ui.error && ui.account && state.autoSync && (desktop || !document.hidden)) {
      if (!live && ui.account.host) void resumeAccount()
      else live?.kick(true)
    }
  },30000)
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
    toast('登录凭据暂时不可用，请解锁系统或重新登录')
    return null
  })
  if (ui.account && !ui.account.uid) {
    ui.account = null
    await call('logout').catch(()=>false)
    toast('旧版网盘同步已停用，本机数据已保留，可登录 Countdown 账号')
  }
  if (ui.account && state.cloud && ui.account.uid !== state.cloud.uid) {
    ui.account = null
    toast('账号与本机数据不符，已停止同步。请重新登录原账号')
  }
  ui.connecting=!!ui.account && state.autoSync
  listen()
  render()
  update(clockNow(state), true)
  background()
  document.body.dataset.ready = 'true'
  void call('ready').catch(report)
  void resumeAccount()
}
void boot().catch(e => {
  main.innerHTML = `<article class="page sheet"><h1>无法打开本机数据</h1>
    <p>${esc(message(e))}</p><p>为保护原有记录，未覆盖数据。请先备份应用数据目录，再重新启动。</p></article>`
})
