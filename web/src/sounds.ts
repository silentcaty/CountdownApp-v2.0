// The original keys stay valid in existing 3.0 backups. Only display names reach the UI.
export const groups = ['经典提醒', '自然敲击', '电子短音'] as const
export const cues = [
  ['1','清脆车铃',0], ['2','双音门铃',0], ['3','电子回声',0], ['4','轻快三音',0],
  ['bowl','静心铜钵',1], ['wood','木质双叩',1], ['glass','玻璃风铃',1], ['pluck','轻柔拨弦',1],
  ['pulse','深海脉冲',2], ['chirp','俏皮滑哨',2], ['ping','短促双哔',2], ['lift','上升滑音',2],
] as const
export type CueId = (typeof cues)[number][0]
export const isCue = (value: unknown): value is CueId => cues.some(([key]) => key === value)
export const cueName = (value: CueId) => cues.find(([key]) => key === value)![1]
export const cueFile = (value: CueId) => 'assets/audio/' + value + (value === '4' ? '.mp3' : '.wav')
