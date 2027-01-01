// Small pinned dependency set for Android's HTTPS account transport. No Gradle installation required.
import { createHash } from 'node:crypto'
import { readFileSync, existsSync, mkdirSync, copyFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { resolve, join } from 'node:path'

const central = 'https://repo.maven.apache.org/maven2/'
const google = 'https://dl.google.com/dl/android/maven2/'
const deps = {
  'okhttp.aar': [central + 'com/squareup/okhttp3/okhttp-android/5.5.1/okhttp-android-5.5.1.aar',
    'CE00FD7751CF7E4F28BA73A0287B3CC0C62B8B83F038E428592EEEF189513EE1'],
  'okio.jar': [central + 'com/squareup/okio/okio-jvm/3.18.1/okio-jvm-3.18.1.jar',
    'B97B640557A650D15411F2BE29AEF558C4E422A83653CB18BA494311DBED18BE'],
  'kotlin.jar': [central + 'org/jetbrains/kotlin/kotlin-stdlib/2.1.21/kotlin-stdlib-2.1.21.jar',
    '263BDC679E1F62012DB7B091796279B6D71CF36F4797A98FF1ACE05835F201C8'],
  'annotations.jar': [google + 'androidx/annotation/annotation-jvm/1.10.0/annotation-jvm-1.10.0.jar',
    'DDD072DDBB553178E205517CE777B2F05AA9E412982D9ECB4EEDC74F1212F697'],
  'startup.aar': [google + 'androidx/startup/startup-runtime/1.2.0/startup-runtime-1.2.0.aar',
    'F51D361D17B30B09CFB9E2AEBF301D113F99437CBF462A066092795FB60EDDD2'],
}
export function androidDeps(java) {
  const jars = []
  mkdirSync('build/deps', { recursive: true })
  for (const [name, [url, hash]] of Object.entries(deps)) {
    const file = resolve('build/deps', name)
    if (!existsSync(file)) execFileSync('curl', ['-fsSL', '--retry', '3', url, '-o', file])
    if (createHash('sha256').update(readFileSync(file)).digest('hex').toUpperCase() !== hash)
      throw Error('Checksum mismatch: ' + name)
    if (file.endsWith('.aar')) {
      const dir = file + '.unpacked'
      mkdirSync(dir, { recursive: true })
      execFileSync(java, ['xf', file], { cwd: dir })
      jars.push(join(dir, 'classes.jar'))
      if (name === 'okhttp.aar') copyFileSync(join(dir, 'assets/PublicSuffixDatabase.list'), 'build/android/assets/PublicSuffixDatabase.list')
    } else jars.push(file)
  }
  return jars
}
