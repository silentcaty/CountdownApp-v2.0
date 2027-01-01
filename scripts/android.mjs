import { mkdirSync, readdirSync, copyFileSync, cpSync, existsSync } from 'node:fs'
import { join, resolve, delimiter } from 'node:path'
import { androidDeps } from './android-deps.mjs'
import { execFileSync } from 'node:child_process'

const env = process.env
const sdk = env.ANDROID_HOME || env.ANDROID_SDK_ROOT
if (!sdk || !env.JAVA_HOME) throw Error('Set JAVA_HOME and ANDROID_HOME before building')
const signing = ['COUNTDOWN_KEYSTORE', 'COUNTDOWN_KEY_ALIAS', 'COUNTDOWN_KEY_PASSWORD'].every(k => !!env[k])
if (!signing && !process.argv.includes('--unsigned')) throw Error('Set the three COUNTDOWN_KEY variables or pass --unsigned')
if (!existsSync('build/web/app.js')) throw Error('Run npm run build first')
const tools = env.ANDROID_BUILD_TOOLS || join(sdk, 'build-tools/36.0.0')
const platform = env.ANDROID_JAR || join(sdk, 'platforms/android-36/android.jar')
const ext = process.platform === 'win32' ? '.exe' : ''
const run = (cmd, ...args) => execFileSync(cmd + ext, args, { stdio: 'inherit' })
const java = tool => join(env.JAVA_HOME, 'bin', tool)
const dest = 'build/android'
const classes = dest + '/classes'
for (const folder of ['dist', classes, dest + '/dex', dest + '/src']) mkdirSync(folder, { recursive: true })
cpSync('android/res', 'build/res', { recursive: true })
cpSync('build/web', dest + '/assets', { recursive: true })
const jars = androidDeps(java('jar') + ext)
const aapt = join(tools, 'aapt2')
run(aapt, 'compile', '--dir', 'build/res', '-o', dest + '/res.zip')
run(aapt, 'link', '-o', dest + '/base.apk', '-I', platform, '--manifest', 'android/AndroidManifest.xml',
  '--java', dest + '/src', dest + '/res.zip')
const sources = readdirSync('android', { recursive: true }).filter(f => f.endsWith('.java')).map(f => join('android', f))
run(java('javac'), '-encoding', 'UTF-8', '-Xlint:-options', '-source', '8', '-target', '8', '-bootclasspath',
  [platform,join(tools,'core-lambda-stubs.jar')].join(delimiter), '-classpath', jars.join(delimiter), '-d', classes, dest + '/src/io/github/silentcaty/countdown/R.java', ...sources)
run(java('jar'), 'cf', dest + '/classes.jar', '-C', classes, '.')
run(java('java'), '-cp', join(tools, 'lib/d8.jar'), 'com.android.tools.r8.D8', '--release', '--min-api', '26',
  '--lib', platform, '--output', dest + '/dex', dest + '/classes.jar', ...jars)
copyFileSync(dest + '/base.apk', dest + '/package.apk')
// jar uses ZIP-standard forward slashes for nested assets on every host, including Windows.
run(java('jar'), 'u0f', dest + '/package.apk', '-C', dest + '/dex', 'classes.dex', '-C', dest, 'assets')
const packed = execFileSync(java('jar') + ext, ['tf', dest + '/package.apk'], { encoding: 'utf8' })
for (const path of ['assets/index.html','assets/assets/clock.svg','assets/assets/phone.webp','assets/assets/audio/1.wav'])
  if (!packed.split(/\r?\n/).includes(path)) throw Error('Missing packaged asset: ' + path)
const aligned = resolve(dest, 'unsigned.apk')
run(join(tools, 'zipalign'), '-f', '4', dest + '/package.apk', aligned)
if (signing) {
  const apk = 'dist/Countdown-Android.apk'
  const signer = join(tools, 'lib/apksigner.jar')
  run(java('java'), '-jar', signer, 'sign', '--ks', env.COUNTDOWN_KEYSTORE, '--ks-key-alias', env.COUNTDOWN_KEY_ALIAS,
    '--ks-pass', 'env:COUNTDOWN_KEY_PASSWORD', '--key-pass', 'env:COUNTDOWN_KEY_PASSWORD',
    '--v4-signing-enabled', 'false', '--out', apk, aligned)
  run(java('java'), '-jar', signer, 'verify', '--verbose', '--print-certs', apk)
  run(join(tools, 'zipalign'), '-c', '4', apk)
} else console.log('Unsigned build:', aligned)
