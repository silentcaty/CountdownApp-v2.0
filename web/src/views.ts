import { btn, esc, icon, type Icon } from './icons.ts'
import { clock, duration, presets, type Plan, type Snapshot } from './timer.ts'
import { getPreferences, history, plans, statistics, type Preferences, type State, dayKey } from './data.ts'
import { platform } from './bridge.ts'
import type { Profile as Account } from './cloud.ts'
import { cueName } from './sounds.ts'

export const desktop = platform === 'macos' || platform === 'windows'
export type Page = 'timer' | 'history' | 'settings'
export interface UI {
  page: Page
  account: Account | null
  syncing: boolean
  connecting: boolean
  error: string
  immersive: boolean
  mini: boolean
  days: number
  limit: number
}
export const timeString = (d: number) => new Date(d).toLocaleTimeString('zh-CN',
  { hour: '2-digit', minute: '2-digit', hour12: false })
export const dateString = (d: number) => new Date(d).toLocaleDateString('zh-CN',
  { month: 'short', day: 'numeric', year: new Date(d).getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined })
export const planId = (s: State) => {
  const id = getPreferences(s).selected
  return plans(s)[id] ? id : 'classic'
}
export function planHint(p: Plan) {
  if (p.mode === 'none') return p.finish ? `结束后休息 ${duration(p.finish)}` : '全程专注，不穿插休息'
  const diff = p.mode === 'random' && p.min !== p.max
  const interval = diff && !(p.min % 60 || p.max % 60) ? `${p.min / 60}–${p.max / 60} 分钟`
    : diff ? duration(p.min) + ' 至 ' + duration(p.max) : duration(p.min)
  return `每 ${interval} 休息 ${duration(p.rest)}`
}
export const planIcon = (id: string): Icon => id === 'classic' ? 'Leaf' : id === 'pomodoro' ? 'Timer'
  : id === 'deep' ? 'BookOpen' : 'Sparkles'
export function header(s: State, ui: UI) {
  const p = getPreferences(s)
  return `<div class="brand"><img src="assets/clock.svg" alt="">Countdown</div>
    <nav aria-label="主要功能">${([['timer', 'Timer', '计时'], ['history', 'ChartNoAxesColumn', '记录'],
      ['settings', 'Settings', '设置']] as [Page, Icon, string][]).map(([key, i, text]) =>
      `<button data-a="nav" data-val="${key}" ${ui.page === key ? 'aria-current="page"' : ''}>${icon(i, 18)}${text}</button>`).join('')}</nav>
    <div class="tools">
      ${desktop && ui.page === 'timer' ? btn('mini', '置顶迷你钟 (M)', 'PictureInPicture2') : ''}
      ${btn('mute', p.muted ? '开启提示音' : '静音', p.muted ? 'VolumeX' : 'Volume2')}
      ${btn('theme', '切换明暗主题', document.documentElement.dataset.dark === 'yes' ? 'Sun' : 'Moon')}
      <button data-a="sync" class="cloud-btn ${ui.error ? 'warn' : ''}" aria-label="账号与同步">
        ${icon(ui.syncing || ui.connecting ? 'CloudSync' : ui.error ? 'CloudOff' : ui.account && s.autoSync ? 'CloudCheck' : 'Cloud', 19)}
        <span>${ui.connecting ? '连接中' : ui.syncing ? '同步中' : ui.error ? '待同步' : ui.account ? s.autoSync ? s.synced ? '已连接' : '连接中' : '手动同步' : '登录'}</span>
      </button>
    </div>`
}

function dial() {
  const ticks = Array.from({ length: 51 }, (_, i) =>
    `<path transform="rotate(${i * 6 - 150} 200 200)" d="M200 29v${i % 5 ? 5 : 10}" opacity="${i % 5 ? .38 : .85}"/>`)
  return `<svg class="ring" viewBox="0 0 400 400" aria-hidden="true">
    <path id="track" d="M108 359.349a184 184 0 1 1 184 0"/>
    <path id="meter" d="M108 359.349a184 184 0 1 1 184 0" stroke-dasharray="963.42"/>
    <g class="ticks">${ticks.join('')}</g>
    <circle id="dot" cx="200" cy="16" r="8.5" transform="rotate(150 200 200)"/>
  </svg>`
}

export function timer(s: State, ui: UI, snap: Snapshot | null) {
  const p = getPreferences(s), run = s.session
  const id = planId(s), plan = run?.plan ?? plans(s)[id]
  const done = snap?.phase === 'done'
  const rest = snap?.phase === 'break' || snap?.phase === 'finish'
  const { today } = statistics(history(s), new Date())
  const task = run?.task ?? s.draft
  const action = !run ? '开始专注' : done ? '再来一次' : run.paused ? rest ? '继续休息' : '继续专注' : '暂停'
  const tone: Icon = rest ? 'Coffee' : done ? 'CircleCheck' : run?.paused ? 'Pause' : run ? 'Focus' : planIcon(id)
  const status = done ? '专注完成' : run?.paused ? '已暂停' : rest ? snap?.phase === 'finish' ? '好好休息' : '短暂小憩' : '专注中'
  if (ui.mini) {
    return `<section class="mini-clock">
      <div class="mini-left">
        <div class="mini-status">${icon(tone, 15)}<span>${run ? status : esc(plan.name)}${task ? ' · ' + esc(task) : ''}</span></div>
        <div id="time" class="digits" role="timer">${clock(snap?.remaining ?? plan.total * 1000)}</div>
      </div>
      ${btn(done ? 'repeat' : 'toggle', action, done ? 'RotateCcw' : run && !run.paused ? 'Pause' : 'Play', 'round mini-primary')}
      ${rest ? btn('skip', '跳过休息', 'SkipForward') : ''}
      ${btn('mini', '展开计时器 (M)', 'Expand')}
      <i id="mini-progress"></i>
    </section>`
  }
  return `<div class="timer-page ${rest ? 'resting' : ''}">
    <section class="center-clock">
      <div class="dial">
        ${dial()}
        <div class="face">
          ${run ? `<div class="status" role="status">${icon(tone)}${status}</div>` :
            `<button data-a="plans" class="plan-switch" title="切换专注方案">${icon(tone)}<span>${esc(plan.name)}</span>${icon('ChevronDown', 16)}</button>`}
          <div id="time" class="digits" role="timer" aria-label="剩余时间">${clock(snap?.remaining ?? plan.total * 1000)}</div>
          ${run ? '<div id="hint" class="hint"></div>' :
            `<button data-a="edit" class="hint" title="调整计时和提醒">${icon(plan.mode === 'none' ? 'Clock3' : 'Coffee', 16)}${planHint(plan)}</button>`}
        </div>
        <div class="task">
          ${run ? `<span>${esc(task || plan.name)}</span>` :
            `<button data-a="task" title="编辑专注任务">${icon('Pencil', 14)}<span>${esc(task || '添加任务')}</span></button>`}
        </div>
      </div>
      <div class="controls">
        ${!run ? btn('edit', '调整计时方案', 'SlidersHorizontal', 'round') :
          btn(done ? 'reset' : 'stop', done ? '返回计时' : '结束计时', done ? 'ArrowLeft' : 'Square', 'round')}
        <button id="start" data-a="${done ? 'repeat' : 'toggle'}" class="primary start">
          ${icon(done ? 'RotateCcw' : run && !run.paused ? 'Pause' : 'Play', 19)}${action}
        </button>
        ${rest ? btn('skip', '跳过休息', 'SkipForward', 'round') :
          btn('immersive', ui.immersive ? '退出沉浸' : '沉浸模式', ui.immersive ? 'Minimize' : 'Maximize', 'round')}
      </div>
    </section>
    <button data-a="nav" data-val="history" class="summary">
      ${icon('Target', 18)}<span>今日专注</span>
      <strong>${Math.floor(today.seconds / 60)}<span> / ${p.goal} 分钟</span></strong>
      <span class="progress"><i style="width:${Math.min(today.seconds * 100 / (p.goal * 60), 100)}%"></i></span>
      <span class="sep"></span>${icon('CircleCheck', 16)}<span>完成 <b>${today.count}</b> 次</span>${icon('ChevronRight', 15)}
    </button>
    ${desktop ? `<button class="corner" data-a="tray">${icon('ArrowDownToLine', 16)}${platform === 'macos' ? '收至菜单栏' : '收至托盘'}</button>` : ''}
  </div>`
}
export function curtain(phase: Snapshot['phase']) {
  const final = phase === 'finish'
  return `<div class="break-symbol">${icon(final ? 'Sunrise' : 'Coffee', 38)}</div>
    <h1>${final ? '专注完成，好好休息' : '休息一下'}</h1>
    <div class="digits" id="break-time"></div>
    <p>${final ? '起身走走，给自己一点空闲。' : '放松肩膀，看看远处。'}</p>
    <div class="break-actions">
      <button class="ghost" data-a="dismiss">返回计时</button>
      <button class="primary" data-a="skip">${icon('SkipForward', 17)}${final ? '结束休息' : '跳过休息'}</button>
    </div>${desktop ? '<small>Esc 跳过休息</small>' : ''}`
}

function heading(kicker: string, title: string, right = '') {
  return `<div class="heading"><div><small>${kicker}</small><h1>${title}</h1></div>${right}</div>`
}
export function records(s: State, ui: UI) {
  const entries = history(s)
  const { chart, streak, today } = statistics(entries, new Date(), ui.days)
  const goal = getPreferences(s).goal
  const max = Math.max(goal * 60, ...chart.map(d => d.seconds))
  const minutes = Math.floor(chart.reduce((a, b) => a + b.seconds, 0) / 60)
  let last = ''
  return `<article class="page">
    ${heading('专注足迹', '我的记录', `<button data-a="export" class="ghost">${icon('Download', 17)}导出备份</button>`)}
    <div class="sheet chart-sheet">
      <div class="totals">
        <div><label>今日专注</label><strong>${Math.floor(today.seconds / 60)} <small>/ ${goal} 分钟</small></strong></div>
        <div><label>今日完成</label><strong>${today.count} <small>次</small></strong></div>
        <div><label>连续专注</label><strong>${streak} <small>天</small></strong></div>
      </div>
      <div class="row"><h3>近 ${ui.days} 天 · ${minutes} 分钟</h3><div class="segments">
        ${[7, 30].map(n => `<button data-a="days" data-val="${n}" aria-pressed="${n === ui.days}">${n} 天</button>`).join('')}
      </div></div>
      <div class="chart" role="group" aria-label="每日专注时长">
        ${chart.map(({ date, seconds }, i) => {
          const label = dateString(+date) + ' · ' + duration(seconds)
          const today = i === chart.length - 1
          const short = today ? '今' : (ui.days === 7 || !(i % 5)) ? date.getDate() : ''
          return `<button data-a="bar" data-val="${label}" class="bar ${today ? 'today' : ''}" title="${label}" aria-label="${label}">
            <i style="height:${Math.max(2, seconds * 90 / max)}%"></i><span>${short}</span></button>`
        }).join('')}
      </div>
    </div>
    <div class="row record-title"><h2>专注明细</h2><span>共 ${entries.length} 条</span></div>
    ${entries.length ? `<div class="sheet records">${entries.slice(0, ui.limit).map(r => {
      const date = dayKey(new Date(r.end)), show = last !== date
      last = date
      return `${show ? `<h3>${dateString(r.end)}</h3>` : ''}<div class="row entry">
        <div class="symbol">${icon(r.completed ? 'CircleCheck' : 'Clock3')}</div>
        <div class="grow"><strong>${esc(r.task || r.name)}</strong><small>${timeString(r.start)} – ${timeString(r.end)} · ${r.completed ? '已完成' : '提前结束'} · 小憩 ${r.rests} 次</small></div>
        <b>${duration(r.focus)}</b>${btn('delete-entry', '删除记录', 'Trash2', 'icon-btn subtle', r.id)}
      </div>`
    }).join('')}${entries.length > ui.limit ? '<button data-a="more" class="wide ghost">显示更多</button>' : ''}</div>` :
      `<div class="sheet empty">${icon('BookOpen', 32)}<h3>还没有专注记录</h3><p>完成一次计时，就能在这里回顾专注时长和小憩次数。</p>
      <button class="primary" data-a="nav" data-val="timer">去计时</button></div>`}
  </article>`
}

function row(i: Icon, text: string, right: string, subtitle = '') {
  return `<div class="row setting"><div class="symbol">${icon(i)}</div><div class="grow"><strong>${text}</strong>${subtitle && `<small>${subtitle}</small>`}</div>${right}</div>`
}
export const toggle = (action: string, checked: boolean, name: string) =>
  `<button data-a="${action}" class="switch" role="switch" aria-label="${name}" aria-checked="${checked}"></button>`
export function options(items: string[][], current: string) {
  return items.map(([v, label]) => `<option value="${esc(v)}" ${v === current ? 'selected' : ''}>${esc(label)}</option>`).join('')
}
function choice(key: keyof Preferences, values: string[][], p: Preferences, name: string) {
  return `<select aria-label="${name}" data-setting="${key}">${options(values, String(p[key]))}</select>`
}
export function settings(s: State, ui: UI) {
  const p = getPreferences(s)
  return `<article class="page">
    ${heading('个性化', '设置', `<button class="ghost" data-a="about">${icon('Info', 17)}关于</button>`)}
    <div class="sheet">
      ${row('Cloud', '账号与同步', `<button class="ghost" data-a="sync">${ui.account ? '管理' : '登录'}${icon('ChevronRight', 16)}</button>`,
        ui.account ? esc(ui.account.user) + (ui.connecting ? ' · 连接中' : ui.error ? ' · 待重试' : s.autoSync ? ' · 实时同步' : ' · 手动同步') : '同一账号跨设备查看和控制计时')}
      ${row('Target', '每日目标', `<button class="text-btn" data-a="goal">${p.goal} 分钟 ${icon('ChevronRight', 15)}</button>`)}
      ${row('SlidersHorizontal', '专注方案', `<button data-a="plans" class="text-btn">管理 ${icon('ChevronRight', 15)}</button>`, '切换、创建或调整计时与休息间隔')}
    </div>
    <h2>声音与提醒</h2><div class="sheet">
      ${row('Bell', '休息提醒', choice('alerts', [['screen', desktop ? '全屏休息' : '深色遮罩'], ['window', '应用内提醒'], ['quiet', '仅计时']], p, '休息提醒'),
        platform === 'android' ? '锁屏提醒需允许系统通知' : '全屏时按 Esc 可跳过当前休息')}
      ${row('Music2', '提示音', `<button data-a="sound" class="text-btn">${s.useCustom && s.custom ? '自定义' : cueName(p.sound)} ${icon('ChevronRight', 15)}</button>`)}
      ${row('Volume2', '音量', `<input type="range" min="0" max="100" id="volume" aria-label="音量" value="${p.volume}"><output id="level">${p.volume}%</output>`)}
      ${row('VolumeX', '静音', toggle('mute', p.muted, '静音'))}
    </div>
    <h2>外观</h2><div class="sheet">
      ${row('Moon', '主题', choice('theme', [['system', '跟随系统'], ['light', '浅色'], ['dark', '深色']], p, '主题'))}
      ${row('Sunrise', '海岸插画', toggle('scene', p.scene, '海岸插画'), '关闭后使用纯色背景')}
    </div>
    <h2>本地数据</h2><div class="sheet">
      ${row('Archive', '备份与恢复', `<button class="text-btn" data-a="import">导入</button><button class="ghost" data-a="export">导出</button>`, 'JSON 文件，不含登录信息和自定义音频')}
    </div>
    <p class="version">Countdown · 3.1.0</p>
  </article>`
}

export function choosePlan(s: State) {
  return `<div class="choose">${Object.entries(plans(s)).map(([id, p]) =>
    `<div class="plan-option ${id === planId(s) ? 'chosen' : ''}"><button data-a="pick" data-val="${id}">
      <span class="symbol">${icon(planIcon(id))}</span>
      <span class="grow"><strong>${esc(p.name)}</strong><small>${planHint(p)}</small></span>
      <span>${clock(p.total * 1000)}</span></button>
      ${btn('edit', '编辑' + p.name, 'Pencil', 'icon-btn', id)}</div>`).join('')}</div>
      <button data-a="new-plan" class="wide ghost">${icon('Plus', 17)}新建方案</button>
      ${s.session ? '<p>新设置将在下一次专注时生效。</p>' : ''}`
}

function number(key: string, label: string, value: number, unit: string, max: number, min = 0, fractional = false) {
  return `<label class="field">${label}<span class="unit"><input name="${key}" type="number"
    inputmode="${fractional ? 'decimal' : 'numeric'}" min="${min}" max="${max}" step="${fractional ? 'any' : '1'}"
    value="${+value.toFixed(4)}" required><span>${unit}</span></span></label>`
}
export function editPlan(id: string, p: Plan) {
  return `<form id="plan" data-val="${esc(id)}">
    <label class="field">方案名称<input name="name" value="${esc(p.name)}" placeholder="给方案起个名字" required maxlength="24"></label>
    <div class="pair">${number('minutes', '专注总时长', Math.floor(p.total / 60), '分钟', 1440)}
      ${number('seconds', '附加秒数', p.total % 60, '秒', 59)}</div>
    <label class="field">小憩方式<select name="mode">${options([['random','随机间隔'],['fixed','固定间隔'],['none','不安排小憩']], p.mode)}</select></label>
    <div id="intervals"><div class="pair">
      ${number('min', '休息间隔', p.min / 60, '分钟', 1440, 0.01, true)}
      ${number('max', '最长间隔', p.max / 60, '分钟', 1440, 0.01, true)}</div>
      ${number('rest', '每次小憩', p.rest, '秒', 3600, 1)}
    </div>
    ${number('finish', '结束后休息', p.finish / 60, '分钟', 120, 0, true)}
    <p>小憩包含在总时长内。间隔可填小数，结束后休息填 0 可关闭。</p>
    <div class="actions">${id ? btn('delete-plan', presets[id] ? '恢复默认方案' : '删除此方案', presets[id] ? 'RotateCcw' : 'Trash2', 'icon-btn', id) : ''}
      <button type="button" class="ghost" data-a="plans">取消</button>
      <button class="primary" type="submit">保存并使用</button>
    </div>
  </form>`
}
