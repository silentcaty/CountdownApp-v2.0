import { call, type LanResult } from './bridge.ts'
import type { Profile } from './cloud.ts'
import { desktop } from './views.ts'
import { icon, esc } from './icons.ts'

export type Peer = { cert:string; url:string; host?:string; registered?:boolean }
export const localURL = 'https://127.0.0.1:46435/'
export function privateService(input: string) {
  const ip=input.trim()
  const parts=ip.split('.').map(Number)
  if (parts.length!==4 || parts.some(n=>!Number.isInteger(n)||n<0||n>255) || parts.join('.')!==ip ||
    !(parts[0]===10 || parts[0]===192 && parts[1]===168 || parts[0]===172 && parts[1]>=16 && parts[1]<32))
    throw Error('请填写电脑上显示的局域网 IPv4 地址')
  return 'https://'+ip+':46435/'
}
export async function fingerprint(cert: string) {
  const der=Uint8Array.from(atob(cert), c=>c.charCodeAt(0))
  const sum=await crypto.subtle.digest('SHA-256',der)
  return Array.from(new Uint8Array(sum), n=>n.toString(16).padStart(2,'0')).join('').toUpperCase().match(/.{4}/g)!.join(' ')
}
export async function localDialog() {
  const networks = desktop ? (await call('lan',{op:'interfaces'})).interfaces || [] : []
  const host = networks.length ? `<form id="host-lan" class="local-card">
    <h3>${icon('Monitor',18)}在这台电脑开启</h3>
    <label class="field">共享网络<select name="ip">${networks.map(n=>`<option value="${esc(n.ip)}">${esc(n.name)} · ${esc(n.ip)}</option>`).join('')}</select></label>
    <p>仅在信任的家庭或办公网络开启。所选子网可访问此电脑的 46435 端口。登录后随应用开启，退出账号或退出程序时关闭。</p>
    <button type="submit" class="primary wide">开启局域网服务</button></form>` :
    desktop ? '<p>未检测到可共享的私有网络。请连接 Wi-Fi 或以太网。</p>' : ''
  return `<p>无需互联网。局域网账号与在线账号独立，数据保存在主机上。互控时请保持电脑开机，并运行 Countdown。</p>${host}
    <form id="join-lan" class="local-card"><h3>${icon('CloudSync',18)}加入已有主机</h3>
    <label class="field">电脑地址<input required name="ip" maxlength="15" autocomplete="off" inputmode="decimal" placeholder="例如 192.168.1.8"></label>
    <p>在电脑的「账号与同步 → 查看配对信息」中查找地址。</p>
    <button type="submit" class="${desktop?'ghost':'primary'} wide">获取设备指纹</button></form>
    <button data-a="internet" class="text-btn wide">返回在线账号</button>`
}
export async function pairing(a: Peer | Profile,confirm: boolean) {
  const address=a.host || new URL(a.url).hostname
  const hash=await fingerprint(a.cert!)
  return `<div class="signin-intro"><div class="symbol">${icon('Monitor',22)}</div>
      <div><strong>${esc(address)}</strong><small>局域网主机地址</small></div></div>
    <p>${confirm ? '请对照电脑上的配对信息。下面四行指纹完全相同，才能继续登录。' : '其他设备连接同一 Wi-Fi 后，打开「登录 → 局域网」，填入上方地址，并核对下方指纹。'}</p>
    <div class="fingerprint">${hash.split(' ').map((v,i)=>v+(i%4===3?'<br>':' ')).join('')}</div>
    ${confirm ? `<button data-a="trust-peer" class="primary wide">指纹一致，继续登录</button>
      <button data-a="lan" class="text-btn wide">取消配对</button>` :
    '<button data-a="sync" class="ghost wide">返回账号管理</button>'}`
}
export function peer(result: LanResult, target: string, host?: string): Peer {
  if (!result.cert || !/^[a-zA-Z0-9+/]{256,6000}={0,2}$/.test(result.cert) || (host && result.ip!==host))
    throw Error('无法核对主机身份，请确认电脑已开启局域网服务')
  return {url:target,cert:result.cert,host,registered:result.registered}
}
