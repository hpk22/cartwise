import {loadEnvFile} from 'node:process'
import {spawn} from 'node:child_process'
import {existsSync} from 'node:fs'
import {fileURLToPath} from 'node:url'

loadEnvFile(fileURLToPath(new URL('.env', import.meta.url)))
const executable = fileURLToPath(new URL('../../work/ngrok/ngrok.exe', import.meta.url))
if (!process.env.NGROK_AUTHTOKEN?.trim()) {
  console.error('Save your ngrok authtoken in NGROK_AUTHTOKEN in .env first.')
  process.exit(1)
}
if (!existsSync(executable)) {
  console.error('Missing workspace ngrok client: work/ngrok/ngrok.exe')
  process.exit(1)
}
// Pass only ngrok credentials and Windows runtime variables to the tunnel.
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  /^(PATH|SYSTEMROOT|WINDIR|TEMP|TMP|USERPROFILE|LOCALAPPDATA|APPDATA|PROGRAMDATA|NGROK_AUTHTOKEN)$/i.test(key)))
const child = spawn(executable, [
  'http', 'http://127.0.0.1:8790',
  '--url=https://liturgistic-nonregimented-kam.ngrok-free.dev',
  '--inspect=false', '--log=stdout', '--log-format=json'
], {env, stdio: 'inherit', windowsHide: true})
child.on('error', () => { console.error('Could not start the ngrok client.'); process.exitCode = 1 })
child.on('exit', code => { process.exitCode = code ?? 1 })
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill())
