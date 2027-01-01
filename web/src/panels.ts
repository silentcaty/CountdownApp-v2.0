import type { Peer } from './local.ts'
import { icon, esc } from './icons.ts'
import { platform } from './bridge.ts'
import { dateString, timeString, toggle, type UI } from './views.ts'
import { service, type Device } from './cloud.ts'
import { cues, groups } from './sounds.ts'
import { getPreferences, type State } from './data.ts'

export const hostName = platform === 'android' ? 'Android' : platform === 'macos' ? 'macOS' : 'Windows'
export type Mode = 'login' | 'register' | 'recover' | 'password' | 'delete'
const labels = { login: '登录', register: '创建账号', recover: '重设密码', password: '更新密码', delete: '永久删除账号' }
export const headings = { ...labels, login:'Countdown 账号', register:'Countdown 账号', password:'修改密码', delete:'确定删除账号？' }
const password = (label: string, key: string, fresh = false) =>
  `<label class="field">${label}<input type="password" name="${key}" maxlength="128" required
    autocomplete="${fresh ? 'new-password' : 'current-password'}" placeholder="${fresh ? '至少 10 个字符' : '输入当前密码'}"></label>`
export function authForm(mode: Mode, user = '', url = service, peer?: Peer) {
  const isNew = mode === 'register' || mode === 'recover'
  const signed = mode === 'password' || mode === 'delete'
  const tabs = mode === 'register' || mode === 'login'
  return `${tabs && peer ? `<div class="signin-intro"><div class="symbol">${icon('Monitor',22)}</div>
    <div><strong>${peer.host ? mode==='register' ? '创建局域网账号' : '登录本机账号' : '登录局域网账号'}</strong>
      <small>主机 · ${esc(peer.host || new URL(peer.url).hostname)}</small></div></div>` :
    tabs ? `<div class="signin-intro"><div class="symbol">${icon('CloudSync',24)}</div>
      <div><strong>在另一台设备接着计时</strong><small>电脑开始，手机也能暂停和继续</small></div></div>
    <div class="signin-tabs">${['login','register'].map(m=>`<button data-a="auth" data-val="${m}"
      aria-pressed="${mode === m}">${m === 'login' ? '登录' : '注册'}</button>`).join('')}</div>` : ''}
    ${mode === 'recover' ? '<p>输入创建账号或上次修改密码时保存的恢复码。重设后，其余设备将退出登录。</p>' : ''}
    ${mode === 'password' ? '<p>修改后，其他设备会退出登录。请保存新的恢复码。</p>' : ''}
    ${mode === 'delete' ? `<p>将永久删除 <b>${esc(user)}</b> 的账号、计时、方案、记录与偏好，并退出所有设备。此操作无法撤销，请先导出需要的备份。</p>` : ''}
    <form id="connect" data-mode="${mode}">
      ${signed ? '' : `<label class="field">用户名<input name="user" required maxlength="32" autocomplete="username"
          spellcheck="false" autocapitalize="none" value="${esc(user)}" placeholder="${mode === 'register' ? '3～32 个汉字、字母、数字、_ 或 -' : '输入 Countdown 用户名'}"></label>`}
      ${mode === 'recover' ? `<label class="field">恢复码<input name="code" required autocomplete="off" spellcheck="false"
        maxlength="64" autocapitalize="none" placeholder="32 位恢复码，可包含短横线"></label>` : ''}
      ${password(mode === 'recover' ? '新密码' : mode === 'password' || mode === 'delete' ? '当前密码' : '密码','password',isNew)}
      ${mode === 'password' ? password('新密码','next',true) : ''}
      ${isNew || mode === 'password' ? password('确认密码','confirm',true) : ''}
      ${!signed && !peer ? `<div class="auth-links">
        <details ${url !== service ? 'open' : ''}><summary>同步服务</summary>
          <label class="field">服务地址<input name="url" type="url" autocomplete="off" autocapitalize="none"
          value="${esc(url)}" spellcheck="false" placeholder="默认 Countdown 服务"></label>
          <p>默认无需配置。只使用你信任的服务器，同一账号的设备请填写相同地址。</p></details>
        ${mode === 'login' ? '<button type="button" class="text-btn" data-a="auth" data-val="recover">忘记密码</button>' : ''}</div>
                <p class="auth-note">登录后会合并本机方案、记录、偏好与任务名，共享同一个计时。服务端可读取这些数据。自定义音频仅保存在本机。</p>` : ''}
      ${peer ? `<p class="auth-note">登录后本机数据和计时将与主机合并。请使用专门的局域网密码。${peer.host ? '每台主机可创建一个账号。' : '请在电脑上注册账号或找回密码。'}</p>` : ''}
      <button type="submit" class="primary wide ${mode === 'delete' ? 'destructive' : ''}" ${platform === 'web' ? 'disabled' : ''}>
        ${platform === 'web' ? '请在安装版中登录' : labels[mode]}</button>
      ${tabs && platform !== 'web' ? peer ?
        `<div class="local-actions"><button type="button" class="text-btn" data-a="internet">返回在线账号</button>
        ${peer.host && mode === 'login' ? '<button type="button" class="text-btn" data-a="auth" data-val="recover">忘记密码</button>' : ''}</div>` :
        `<button data-a="lan" class="text-btn wide" type="button">${icon('Monitor',16)}使用局域网同步</button>` : ''}
      ${tabs ? '' : `<button type="button" class="text-btn wide" data-a="sync">返回${signed ? '账号管理' : '登录'}</button>`}
    </form>`
}
export function rescuePanel(code: string) {
  return `<div class="signin-intro"><div class="symbol">${icon('ShieldCheck',24)}</div>
    <div><strong>请妥善保存恢复码</strong><small>只在这里显示一次</small></div></div>
    <p>忘记密码时，需要用它来重设密码。请将恢复码存放在安全的地方，不要分享给他人。</p>
    <div id="rescue" tabindex="0" aria-label="恢复码">${esc(code.match(/.{1,4}/g)?.join('-'))}</div>
    <button class="primary wide" data-a="saved-code">我已保存</button>`
}
export function profilePanel(s: State, ui: UI) {
  const a = ui.account!
  const waiting = s.cloud?.pending || s.cloud?.dirty.length
  const status = ui.error || (ui.connecting || ui.syncing || waiting && s.autoSync ? '正在同步…' : s.synced ?
    '上次同步 ' + dateString(s.synced) + ' ' + timeString(s.synced) : '正在连接…')
  return `<div class="signin-intro"><div class="symbol">${icon(ui.error ? 'CloudOff' : 'CloudCheck',24)}</div>
    <div><strong>${esc(a.user)}</strong><small id="live-status" class="${ui.error ? 'warn' : ''}">${esc(status)}</small></div></div>
    <div class="row"><div><strong>实时同步</strong><small>共享同一个计时、方案、记录和偏好</small></div>
      ${toggle('auto', s.autoSync, '实时同步')}</div>
    ${s.autoSync ? '' : '<p>自动同步已关闭，可手动同步。多端操作发生冲突时，保留服务器先收到的计时操作。</p>'}
    <div class="cloud-actions">
    <button class="ghost wide" data-a="sync-now" ${ui.syncing ? 'disabled' : ''}>${icon('RefreshCw',16)}立即同步</button>
    <button class="ghost wide" data-a="devices">${icon('Monitor',16)}登录设备</button></div>
    <div class="user-settings">
      ${a.cert ? `<button data-a="pair-info">查看配对信息${icon('ChevronRight',16)}</button>` : ''}
      <button data-a="auth" data-val="password">修改密码${icon('ChevronRight',16)}</button>
      <button data-a="auth" data-val="delete">删除账号${icon('ChevronRight',16)}</button>
    </div><small class="account-origin">${esc(a.host ? '本机提供局域网同步 · ' + a.host : a.cert ? '局域网 · ' + new URL(a.url).hostname : a.url === service ? 'Countdown 账号服务' : a.url)}</small>
    <button class="text-btn wide" data-a="disconnect">退出登录</button>`
}
export function devicesPanel(list: Device[], current: string) {
  return `<p>可让其他设备退出登录。最多保留最近登录的 12 台设备。</p>
    <div class="devices">${list.map(d=>`<div class="row">
    <div><strong>${esc(d.title)} · ${esc(d.id.slice(0,4))}</strong>
    <small>${dateString(d.created)} ${timeString(d.created)} 登录</small></div>
    ${d.id === current ? '<strong class="local-badge">本机</strong>' :
    `<button class="ghost" data-a="revoke-check" data-val="${esc(d.id)}">移除</button>`}</div>`).join('')}</div>
    <button class="ghost wide" data-a="sync">返回账号管理</button>`
}

export function soundsPanel(s: State) {
  const p = getPreferences(s)
  const selected = s.useCustom && s.custom ? 'custom' : p.sound
  const item = (key: string, title: string) => `<div class="cue ${selected === key ? 'chosen' : ''}">
    <button data-a="choose-sound" data-val="${key}" aria-pressed="${selected === key}" title="${esc(title)}">
      <span class="cue-check">${icon('Check',14)}</span><span>${esc(title)}</span></button>
    <button data-a="preview" data-val="${key}" aria-label="试听${esc(title)}" title="试听${esc(title)}">${icon('Play',15)}</button></div>`
  return `<div class="cue-groups">${groups.map((name,i)=>`<section><h3>${name}</h3><div class="cue-grid">
    ${cues.filter(c=>c[2] === i).map(([key,title])=>item(key,title)).join('')}</div></section>`).join('')}
    ${s.custom ? `<section><h3>本机音频</h3>${item('custom',s.custom)}</section>` : ''}</div>
    <button class="ghost wide" data-a="audio">${icon('FileMusic',17)}导入音频</button>
    <p class="auth-note">点名称选用，点播放键单独试听。${p.volume ? '试听音量 ' + p.volume + '%' : '当前音量为零'}。可导入 8 MB 以内的 MP3、WAV 或设备支持的 OGG，仅本机可用。</p>`
}
